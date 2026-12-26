import {
  $, api, el, istDateTime, istDay, LANGS, poll, REASONS, renderIfChanged, renderMessages,
  sendOnEnter, showNote, whileBusy,
} from './common.js';

const COST_LIMIT_INR = 10;
const FILTERS = ['status', 'reason', 'brand', 'lang', 'q', 'page'];
const STATUSES = {
  needs_ops: 'Needs desk', with_ops: 'With desk', open: 'Waiting for customer', backlog: 'No chat yet',
  rescued: 'Rescued', rto: 'Returning', opted_out: 'Opted out', closed: 'Closed',
};
const OUTCOMES = {
  reattempt: 'New delivery booked', address_update: 'Address corrected', prepaid: 'Changed to prepaid',
  rto: 'Return to seller', opt_out: 'Customer opted out', abuse: 'Closed after abuse', no_reply: 'No reply',
};
const WRITES = { ...OUTCOMES, address: 'Address corrected' };
const WRITE_STATUS = { pending: 'Pending', done: 'Done', failed: 'Failed', unknown: 'No clear answer', cancelled: 'Cancelled' };
const SOURCES = { tms_record: 'Courier system record', agent: 'Agent', tms: 'Courier system', ops: 'Desk', system: 'System' };

// Timeline entries in plain words. Anything not listed shows its own name with spaces.
const EVENTS = {
  ndr_received: 'Failed delivery received', chat_opened: 'Chat started', message_read: 'Customer message read', reminder_sent: 'Reminder sent',
  handed_to_desk: 'Handed to the desk', taken_back: 'Agent carried on', desk_took_over: 'Desk took over', given_back_to_agent: 'Given back to the agent',
  desk_action: 'Desk asked for a change', closed_by_desk: 'Closed by the desk', closed_politely: 'Closed politely', opted_out: 'Customer opted out',
  message_blocked: 'Message not sent', changed_outside: 'Changed outside this app', language_changed: 'Language changed',
};
const eventName = (e) => EVENTS[e] ?? (e.charAt(0).toUpperCase() + e.slice(1)).replaceAll('_', ' ');
const SLOT_ENDS = { morning: 12, afternoon: 16, evening: 20 }; // same hours as src/clock.ts
const istHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));

const rupees = (n) => `Rs ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const orDash = (value, format = String) => (value === null || value === undefined ? '-' : format(value));

// --- State. The URL holds the filters and the selected shipment, so links and Back work. ---

let detail = null; // last loaded detail
let detailVersion = 0; // goes up on every action or new selection, so a slow poll cannot undo it
let loggedIn = false;
let pendingWrite = null; // a desk action the courier system has not confirmed yet

const params = () => new URLSearchParams(location.search);
const selectedId = () => params().get('id');

function urlWith(changes) {
  const next = params();
  for (const [key, value] of Object.entries(changes)) value ? next.set(key, value) : next.delete(key);
  return `/console${next.size ? `?${next}` : ''}`;
}

function setFilter(changes) {
  history.replaceState(null, '', urlWith({ page: '', ...changes }));
  showFilters();
  $('list').scrollTop = 0;
  $('list').classList.add('stale');
  refresh();
}

function select(id) {
  history.pushState(null, '', urlWith({ id }));
  showSelection();
  refresh();
}

// --- Loading ---

// Runs a load or an action. A 401 always means: show the login form.
async function withLogin(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err.status !== 401) throw err;
    showLogin();
  }
}

let metricsAt = 0;
async function refresh() {
  if (!loggedIn) return;
  try {
    await withLogin(() => Promise.all([loadList(), loadDetail(), loadMetrics()]));
    showNote($('connection'), '');
  } catch (err) {
    showNote($('connection'), `Could not refresh, trying again. ${err.message}`);
  }
}

function listQuery() {
  const query = new URLSearchParams();
  for (const key of FILTERS) if (params().get(key)) query.set(key, params().get(key));
  return String(query);
}

async function loadList() {
  const query = listQuery();
  const list = await api(`/api/console/conversations?${query}`);
  if (query !== listQuery()) return; // filters changed while loading
  $('list').classList.remove('stale');
  const pages = Math.max(1, Math.ceil(list.total / list.per_page));
  if (list.page > pages) return setFilter({ page: String(pages) });
  renderList(list, pages);
}

async function loadDetail() {
  const id = selectedId();
  if (!id) return;
  const version = detailVersion;
  try {
    const next = await api(`/api/console/conversations/${encodeURIComponent(id)}`);
    if (version === detailVersion) renderDetail(next);
  } catch (err) {
    if (err.status !== 404) throw err;
    if (version !== detailVersion) return;
    $('detail').hidden = true;
    $('detail-empty').hidden = false;
    $('detail-empty').textContent = 'This shipment was not found.';
  }
}

async function loadMetrics() {
  // Less often than the list: it reads every row, and a free database has a monthly limit.
  if (Date.now() - metricsAt > 30_000) {
    renderMetrics(await api('/api/console/metrics'));
    metricsAt = Date.now(); // only after it worked: the first try is made before the login
  }
}

// --- Metrics ---

function renderMetrics(m) {
  const percent = (n) => `${Math.round(n * 10) / 10}%`;
  const minutes = (n) => (n < 60 ? `${Math.round(n)} min` : `${(n / 60).toFixed(1)} h`);
  const tiles = [
    // label, value, small print, bad
    ['Rescued', m.rescued, `of ${m.contacted} contacted`],
    ['Rescue rate', orDash(m.rescue_rate_pct, percent)],
    ['Cost per rescue', orDash(m.cost_per_rescue_inr, rupees), m.ai === 'on' ? `AI only, limit Rs ${COST_LIMIT_INR}` : m.ai === 'off' ? 'no AI model connected' : `AI ${m.ai}, using rules`, m.cost_per_rescue_inr > COST_LIMIT_INR || !['on', 'off'].includes(m.ai)],
    ['Contacted within 30 min', orDash(m.contacted_within_30m_pct, percent)],
    ['Needs attention', m.needs_attention, m.silent ? `and ${m.silent} who never replied` : '', m.needs_attention > 0],
    ['Median time to resolve', orDash(m.median_resolve_min, minutes)],
    ['Write failures', m.writes_failed, 'courier system', m.writes_failed > 0],
    ['Double bookings', m.double_bookings, 'must be 0', m.double_bookings > 0],
  ];
  renderIfChanged($('metrics'), tiles, () => tiles.map(([label, value, small, bad]) =>
    el('div', { className: bad ? 'bad' : '' }, el('dt', {}, label), el('dd', {}, String(value), small && el('small', {}, ` ${small}`)))));

  const table = (title, columns, rows) => el('table', {},
    el('thead', {}, el('tr', {}, ...[title, ...columns].map((h) => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, ...rows.map(([name, ...counts]) =>
      el('tr', {}, el('th', { scope: 'row' }, name), ...counts.map((n) => el('td', {}, orDash(n)))))));
  renderIfChanged($('breakdown'), [m.by_reason, m.by_brand, m.by_lang], () => [
    table('Reason', ['Total', 'Contacted', 'Rescued'], m.by_reason.map((r) => [REASONS[r.reason_code] ?? r.reason_code, r.total, r.contacted, r.rescued])),
    table('Brand', ['Total', 'Contacted', 'Rescued'], m.by_brand.map((r) => [r.brand, r.total, r.contacted, r.rescued])),
    table('Language', ['Contacted', 'Rescued'], m.by_lang.map((r) => [LANGS[r.lang] ?? r.lang, r.contacted, r.rescued])),
  ]);

  const { last_poll_at, last_error, seen } = m.ingest;
  $('ingest').textContent = `Courier system last checked ${last_poll_at ? istDateTime(last_poll_at) : 'never'}, ${orDash(seen)} failed deliveries seen`
    + (last_error ? `. Last error: ${last_error}` : '');
  $('ingest').classList.toggle('error-text', Boolean(last_error));

  fillSelect('brand', 'All brands', Object.fromEntries(m.by_brand.map((r) => [r.brand, r.brand])));
}

// --- Filters ---

const field = (name) => $('filters').elements[name];

function fillSelect(name, allLabel, options) {
  const current = params().get(name) ?? '';
  const all = { '': allLabel, ...(current && { [current]: current }), ...options };
  renderIfChanged(field(name), all, () => Object.entries(all).map(([value, label]) => el('option', { value }, label)));
  field(name).value = current;
}

function showFilters() {
  fillSelect('reason', 'All reasons', REASONS);
  fillSelect('lang', 'All languages', LANGS);
  field('brand').value = params().get('brand') ?? '';
  if (document.activeElement !== field('q')) field('q').value = params().get('q') ?? '';
}

let searchTimer;
$('filters').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const apply = () => setFilter({ [e.target.name]: e.target.value.trim() });
  if (e.target.name === 'q') searchTimer = setTimeout(apply, 300);
  else apply();
});
$('filters').addEventListener('submit', (e) => e.preventDefault());

// --- List ---

function renderList({ data, page, total, counts }, pages) {
  const status = params().get('status') ?? '';
  renderIfChanged($('statuses'), [counts, status], () => {
    const all = Object.values(counts).reduce((sum, n) => sum + n, 0);
    return Object.entries({ '': 'All', ...STATUSES }).map(([value, label]) => {
      const button = el('button', { type: 'button', data: { key: `status-${value}` }, onclick: () => setFilter({ status: value }) },
        `${label} `, el('span', { className: 'count' }, String(value ? counts[value] ?? 0 : all)));
      button.setAttribute('aria-pressed', String(value === status));
      return button;
    });
  });

  const id = selectedId();
  renderIfChanged($('list'), [data, id], () => (data.length ? data.map((row) => rowNode(row, id))
    : [el('p', { className: 'empty' }, listQuery() ? 'No shipments match these filters.' : 'No failed deliveries yet.')]));

  $('page-info').textContent = `Page ${page} of ${pages}, ${total} in all`;
  $('prev').disabled = page <= 1;
  $('next').disabled = page >= pages;
  $('prev').onclick = () => setFilter({ page: String(page - 1) });
  $('next').onclick = () => setFilter({ page: String(page + 1) });
}

function waited(since) {
  if (!since) return '';
  const min = Math.floor((Date.now() - new Date(since)) / 60000);
  return min < 1 ? '' : ` · last message ${min < 60 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} days`} ago`;
}

function rowNode(row, id) {
  return el('a', {
    className: `row ${row.needs_attention ? 'attention' : ''}`,
    href: urlWith({ id: row.id }),
    data: { key: row.id, id: row.id },
    ariaCurrent: String(row.id) === id && 'true',
  },
  el('span', { className: 'row-top' },
    el('strong', {}, row.awb),
    el('span', { className: `status ${row.status}` }, STATUSES[row.status] ?? row.status),
    el('span', { className: 'row-time' }, istDateTime(row.last_message_at ?? row.attempted_at))),
  row.needs_attention && el('span', { className: 'row-attention' }, `Needs attention${row.attention_reason ? `: ${row.attention_reason}` : ''}${waited(row.last_message_at)}`),
  el('span', { className: 'row-meta' }, [row.brand, REASONS[row.reason_code] ?? row.reason_code, LANGS[row.lang] ?? row.lang, row.customer_name_masked].filter(Boolean).join(' · ')),
  row.last_message && el('span', { className: 'row-last', dir: 'auto' }, row.last_message));
}

$('list').addEventListener('click', (e) => {
  const row = e.target.closest('a.row');
  if (!row || e.ctrlKey || e.metaKey || e.shiftKey) return; // let the browser open new tabs
  e.preventDefault();
  if (row.dataset.id !== selectedId()) select(row.dataset.id);
  $('detail-pane').focus({ preventScroll: true });
  window.scrollTo(0, 0); // on phones the page itself scrolls
});

// --- Detail ---

// Called when another shipment is selected: clears everything that belongs to the old one.
function showSelection() {
  const id = selectedId();
  detailVersion++;
  detail = null;
  pendingWrite = null;
  $('workspace').classList.toggle('has-selection', Boolean(id));
  $('detail').hidden = true;
  $('detail-empty').hidden = false;
  $('detail-empty').textContent = id ? 'Loading...' : 'Select a shipment to see its chat and history.';
  for (const form of $('detail').querySelectorAll('form')) form.reset();
  for (const section of $('actions').querySelectorAll('details')) section.open = false;
  showNote($('d-note'), '');
  showNote($('action-note'), '');
  renderMessages($('d-messages'), [], 'ops');
  for (const row of $('list').querySelectorAll('a.row')) {
    row.dataset.id === id ? row.setAttribute('aria-current', 'true') : row.removeAttribute('aria-current');
  }
}

function renderDetail(d) {
  const firstShow = !detail;
  // A write we told the desk was not confirmed has now been settled.
  const waiting = pendingWrite && d.writes.find((w) => w.id === pendingWrite.id);
  if (waiting && waiting.status !== 'pending') {
    waiting.status === 'done' ? showNote($('action-note'), ACTION_DONE[waiting.kind], 'ok') : showNote($('action-note'), `Not done: ${waiting.last_error ?? 'the courier system refused it'}`);
    pendingWrite = null;
  }
  detail = d;
  const deskHasChat = d.controlled_by === 'ops';
  const optedOut = d.status === 'opted_out';
  const noChat = d.status === 'backlog';
  $('detail').hidden = false;
  $('detail-empty').hidden = true;

  $('d-title').textContent = `AWB ${d.awb}`;
  $('d-sub').textContent = [d.brand, REASONS[d.reason_code] ?? d.reason_code, STATUSES[d.status] ?? d.status].join(' · ');
  showNote($('d-attention'), d.needs_attention ? `Needs attention${d.attention_reason ? `: ${d.attention_reason}` : ''}` : '', 'warn');

  $('open-chat').hidden = !noChat;
  $('takeover').hidden = noChat || deskHasChat;
  $('release').hidden = !deskHasChat;
  $('resolve').hidden = !(deskHasChat || d.status === 'needs_ops' || d.status === 'with_ops');

  $('d-no-messages').hidden = d.messages.length > 0;
  $('d-messages').hidden = d.messages.length === 0;
  renderMessages($('d-messages'), d.messages, 'ops');
  if (firstShow) $('d-messages').scrollTop = $('d-messages').scrollHeight;
  $('message-form').hidden = !deskHasChat || optedOut;
  $('d-control').textContent = optedOut ? 'The customer opted out. No more messages can be sent.'
    : noChat ? 'No chat has been started with this customer.'
    : deskHasChat ? 'The desk is handling this chat. The agent will not reply.'
    : 'The agent is handling this chat. Take over to send a message.';

  const facts = {
    Customer: [d.customer_name_masked, d.phone ?? d.phone_masked].filter(Boolean).join(', '),
    Item: d.item,
    'Cash to collect': orDash(d.cod_amount, rupees),
    Address: d.address_masked,
    Language: LANGS[d.lang] ?? d.lang,
    'Failed attempt': `No. ${d.attempt_no}, ${istDateTime(d.attempted_at)}`,
    'Courier remark': d.courier_remark,
    'New delivery': d.scheduled && scheduleText(d.scheduled),
    Outcome: OUTCOMES[d.outcome] ?? d.outcome,
    'Customer chat': d.chat_url,
  };
  renderIfChanged($('facts'), facts, () => Object.entries(facts).filter(([, value]) => value).flatMap(([name, value]) => [
    el('dt', {}, name),
    el('dd', {}, name === 'Customer chat' ? chatLink(value) : value),
  ]));

  renderIfChanged($('writes'), d.writes, () => (d.writes.length ? d.writes.map((w) => el('li', { className: ['failed', 'unknown'].includes(w.status) ? 'bad' : '' },
    el('div', {}, el('strong', {}, WRITES[w.kind] ?? w.kind), ` · ${WRITE_STATUS[w.status] ?? w.status} · ${w.attempts} ${w.attempts === 1 ? 'try' : 'tries'}`),
    el('div', {}, plain(w.payload_masked)),
    w.last_error && el('div', { className: 'error-text' }, `Last error: ${w.last_error}`),
    el('div', { className: 'muted' }, istDateTime(w.done_at ?? w.created_at)))) : [el('li', { className: 'muted' }, 'Nothing sent to the courier system yet.')]));

  renderIfChanged($('timeline'), d.timeline, () => (d.timeline.length ? d.timeline.map((t) => el('li', { className: t.ok === false ? 'bad' : '' },
    el('div', {}, el('strong', {}, eventName(t.event)), t.ok === false && el('span', { className: 'error-text' }, ' Failed')),
    t.detail && el('div', {}, plain(t.detail)),
    el('div', { className: 'muted' }, `${istDateTime(t.at)} · ${SOURCES[t.source] ?? t.source}`))) : [el('li', { className: 'muted' }, 'Nothing has happened yet.')]));

  renderDates();
}

function chatLink(chatUrl) {
  const { href, protocol } = new URL(chatUrl, location.origin);
  return /^https?:$/.test(protocol) ? el('a', { href, target: '_blank', rel: 'noopener' }, 'Open as the customer') : chatUrl;
}

// Payloads may arrive as text or as an object.
function plain(value) {
  if (value === null || typeof value !== 'object') return orDash(value);
  return Object.entries(value).filter(([, v]) => v !== null && v !== '').map(([k, v]) => `${k}: ${plain(v)}`).join(', ');
}

// --- Delivery dates: today to 3 days ahead in IST, never a Sunday ---

const utcDay = (isoDay) => new Date(`${isoDay}T00:00:00Z`); // a plain calendar day, no time zone shifts
const dayLabel = (isoDay) => utcDay(isoDay).toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const scheduleText = ({ date, slot }) => `${dayLabel(date)}, ${slot}`;

function renderDates() {
  const days = [0, 1, 2, 3].map((ahead) => {
    const day = utcDay(istDay());
    day.setUTCDate(day.getUTCDate() + ahead);
    return day;
  }).filter((day, ahead) => day.getUTCDay() !== 0 && (ahead > 0 || istHour() < SLOT_ENDS.evening)).map((day) => day.toISOString().slice(0, 10));
  const chosen = $('dates').value;
  renderIfChanged($('dates'), days, () => days.map((day) => el('option', { value: day }, dayLabel(day))));
  if (days.includes(chosen)) $('dates').value = chosen;
  showSlots();
}

// Slots that are over today cannot be picked.
function showSlots() {
  const today = $('dates').value === istDay();
  for (const option of $('slots').options) option.disabled = today && istHour() >= SLOT_ENDS[option.value];
  if ($('slots').selectedOptions[0]?.disabled) $('slots').value = [...$('slots').options].find((o) => !o.disabled)?.value ?? '';
}
$('dates').addEventListener('change', showSlots);

// --- Things the desk can do ---

// Posts to the selected shipment, then reloads. The note goes where the user is looking.
// Returns true when it worked.
async function act(button, path, body, note, doneText) {
  const id = selectedId();
  const stillHere = () => selectedId() === id;
  return whileBusy(button, async () => {
    showNote(note, '');
    try {
      const done = await withLogin(() => postWithOverride(`/api/console/conversations/${encodeURIComponent(id)}/${path}`, body));
      if (!done || !stillHere()) return false;
      // The server may still be trying. Never say "booked" before the courier system does.
      const last = path === 'action' ? done.writes?.at(-1) : null;
      if (last?.status === 'pending') {
        pendingWrite = { id: last.id };
        showNote(note, 'Not confirmed yet. The courier system is not answering, so we keep trying. This note will change when it does.', 'warn');
      } else showNote(note, doneText, 'ok');
      return true;
    } catch (err) {
      if (stillHere()) showNote(note, err.message);
      return false;
    } finally {
      if (stillHere()) detailVersion++; // ignore polls that started before this
      metricsAt = 0;
      await refresh(); // the button stays off until the new state is on screen
    }
  });
}

// If a delivery is already booked, the user must confirm before a second one is sent.
async function postWithOverride(path, body) {
  const options = { method: 'POST', timeoutMs: 60000 };
  try {
    return await api(path, { ...options, body });
  } catch (err) {
    if (err.code !== 'ALREADY_SCHEDULED') throw err;
    const booked = detail?.scheduled ? ` for ${scheduleText(detail.scheduled)}` : '';
    const goAhead = await confirmDialog(body.kind !== 'reattempt' ? {
      title: detail?.scheduled ? 'A delivery is already booked' : 'An update is still being sent',
      text: `${err.message}. If you go ahead, your change is sent on top of it.`,
      no: 'Keep it as it is',
      yes: 'Go ahead anyway',
    } : {
      title: 'A delivery is already booked',
      text: `This shipment already has a new delivery booked${booked}. The courier system does not cancel it. If you go ahead, the courier may get this shipment twice.`,
      no: 'Keep the current booking',
      yes: 'Go ahead anyway',
    });
    if (!goAhead) return false;
    return await api(path, { ...options, body: { ...body, override: true } });
  }
}

function confirmDialog({ title, text, no, yes }) {
  const dialog = $('confirm');
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-no').textContent = no;
  $('confirm-yes').textContent = yes;
  dialog.returnValue = 'no'; // Escape keeps this value
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

$('open-chat').onclick = (e) => act(e.currentTarget, 'open', undefined, $('d-note'), 'Chat started.');
$('takeover').onclick = async (e) => {
  if (await act(e.currentTarget, 'takeover', undefined, $('d-note'), 'You have the chat. The agent has stopped.')) $('message').focus();
};
$('release').onclick = (e) => act(e.currentTarget, 'release', undefined, $('d-note'), 'The agent has the chat again.');

$('message-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('message').value.trim();
  if (!text) return;
  $('message').readOnly = true;
  if (await act($('message-send'), 'messages', { text, client_id: crypto.randomUUID() }, $('d-note'), '')) $('message').value = '';
  $('message').readOnly = false;
});
sendOnEnter($('message'));

const ACTION_DONE = { reattempt: 'Delivery booked.', address: 'Address saved.', prepaid: 'Changed to prepaid.', rto: 'Return to seller requested.' };

for (const form of document.querySelectorAll('form[data-kind]')) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { kind } = form.dataset;
    const values = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, value.trim()]));
    if (kind === 'rto' && !await confirmDialog({
      title: 'Return this shipment to the seller?',
      text: 'The customer will not get this order. This cannot be undone here.',
      no: 'Cancel',
      yes: 'Return to seller',
    })) return;
    const button = form.querySelector('button');
    if (await act(button, 'action', { kind, ...values }, $('action-note'), ACTION_DONE[kind])) form.reset();
  });
}

$('resolve-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const note = form.elements.note.value.trim();
  if (await act(form.querySelector('button'), 'resolve', { note }, $('action-note'), 'Marked as resolved.')) form.reset();
});

$('back').onclick = () => {
  const id = selectedId();
  select('');
  [...$('list').querySelectorAll('a.row')].find((row) => row.dataset.id === id)?.focus();
};

// --- Login and start ---

async function showLogin() {
  loggedIn = false;
  $('loading').hidden = true;
  $('app').hidden = true;
  $('login').hidden = false;
  $('password').focus();
  try {
    const { demo_password } = await api('/api/config');
    $('demo-hint').textContent = demo_password ? `Demo password: ${demo_password}` : '';
    $('demo-hint').hidden = !demo_password;
  } catch { /* the hint is optional */ }
}

async function showApp() {
  loggedIn = true;
  $('loading').hidden = true;
  $('login').hidden = true;
  $('app').hidden = false;
  await refresh();
}

$('login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  whileBusy($('login-button'), async () => {
    showNote($('login-note'), '');
    try {
      await api('/api/login', { body: { password: $('password').value } });
      $('password').value = '';
      await showApp();
    } catch (err) {
      showNote($('login-note'), err.status === 401 ? 'That password is not right.' : err.message);
    }
  });
});

$('logout').onclick = async () => {
  try {
    await api('/api/logout', { method: 'POST' });
    location.assign('/console');
  } catch (err) {
    showNote($('connection'), `Could not log out. ${err.message}`);
  }
};

window.addEventListener('popstate', () => {
  showFilters();
  if (String(detail?.id ?? '') !== (selectedId() ?? '')) showSelection();
  refresh();
});

$('list').append(el('p', { className: 'empty' }, 'Loading...'));
showFilters();
showSelection();
loggedIn = true;
await withLogin(loadMetrics).catch(() => {}); // find out if we are logged in; refresh reports other errors
if (loggedIn) await showApp();
poll(refresh, 5000);
