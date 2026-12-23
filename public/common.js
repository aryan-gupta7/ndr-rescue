// Shared by the landing page, the customer chat and the ops console.
// All server and customer text goes through textContent (see el), never innerHTML.

export const LANGS = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil' };

export const REASONS = {
  CUSTOMER_NOT_REACHABLE: 'Customer not reachable',
  ADDRESS_ISSUE: 'Address issue',
  FUTURE_DELIVERY_REQUESTED: 'Later delivery requested',
  CUSTOMER_REFUSED: 'Customer refused',
  COD_NOT_READY: 'Cash not ready',
};

export const $ = (id) => document.getElementById(id);

// --- Server calls ---

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api(path, { body, method = body ? 'POST' : 'GET', timeoutMs = 20000 } = {}) {
  let res;
  let data;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    data = await res.json().catch((err) => {
      if (err instanceof SyntaxError) return null; // not JSON, e.g. a proxy error page
      throw err;
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Could not reach the server. Check your connection and try again.');
  }
  if (!res.ok || (data === null && res.status !== 204)) {
    throw new ApiError(res.status, data?.error?.code ?? 'UNKNOWN',
      data?.error?.message ?? `The server could not do this (error ${res.status}).`);
  }
  return data;
}

// Runs fn, waits for it to finish, then waits again, so calls never overlap.
// Skips while the tab is hidden and catches up when it is shown again.
export function poll(fn, everyMs) {
  let running = false;
  const run = async () => {
    if (running || document.hidden) return;
    running = true;
    try { await fn(); } finally { running = false; }
  };
  const loop = async () => {
    await run().catch(console.error);
    setTimeout(loop, everyMs);
  };
  setTimeout(loop, everyMs);
  document.addEventListener('visibilitychange', () => run().catch(console.error));
}

// --- DOM ---

// el('a', { className: 'x', href: '/y' }, 'text', childNode). Strings become text nodes.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  const { data, ariaCurrent, ...rest } = props;
  Object.assign(node, rest);
  Object.assign(node.dataset, data);
  if (ariaCurrent) node.setAttribute('aria-current', ariaCurrent);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// Rebuilds a box only when its data changed, and keeps its scroll and focus.
// Focusable children need data: { key } to get their focus back.
const lastData = new WeakMap();
export function renderIfChanged(box, data, build) {
  const json = JSON.stringify(data);
  if (lastData.get(box) === json) return;
  lastData.set(box, json);
  const key = box.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
  const { scrollTop } = box;
  box.replaceChildren(...build(data));
  box.scrollTop = scrollTop;
  if (key) [...box.querySelectorAll('[data-key]')].find((n) => n.dataset.key === key)?.focus({ preventScroll: true });
}

// Disables a button while fn runs, so one click cannot send twice.
export async function whileBusy(button, fn) {
  if (button.disabled) return;
  const hadFocus = document.activeElement === button;
  button.disabled = true;
  try { return await fn(); } finally {
    button.disabled = false;
    if (hadFocus && document.activeElement === document.body) button.focus();
  }
}

export function showNote(node, text, kind = 'error') {
  node.textContent = text ?? '';
  node.className = `note ${kind}`;
  node.hidden = !text;
}

// Enter sends, Shift+Enter adds a line. isComposing: Enter is also used to pick
// a word in Hindi and Tamil keyboards, and that must not send.
export function sendOnEnter(textarea) {
  textarea.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    textarea.form.requestSubmit();
  });
}

// --- Times, always IST ---

const IST = 'Asia/Kolkata';
const timeFormat = new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true });
const dayFormat = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' });
const isoDayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' });

export const istDay = (date = new Date()) => isoDayFormat.format(date); // "2026-12-23"
export const istTime = (iso) => timeFormat.format(new Date(iso));

export function istDateTime(iso) {
  if (!iso) return '-';
  const date = new Date(iso);
  return istDay(date) === istDay() ? timeFormat.format(date) : `${dayFormat.format(date)}, ${timeFormat.format(date)}`;
}

// --- Messages ---

// Turns https links into anchors. Anything else, including http: and javascript:, stays plain text.
export function linkify(text) {
  return text.split(/(https:\/\/[^\s<>"']+)/).flatMap((part, i) => {
    if (i % 2 === 0) return part ? [part] : [];
    const link = part.replace(/[.,;:!?)\]।]+$/, '');
    if (!URL.canParse(link)) return [part];
    return [el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, link), part.slice(link.length)];
  });
}

function messageNode(message, mine) {
  const { from, text, at } = message;
  if (from === 'system') return el('div', { className: 'msg system' }, ...linkify(text), ` · ${istTime(at)}`);
  const label = { ops: 'Support team', agent: mine === 'ops' && 'Agent', customer: mine === 'ops' && 'Customer' }[from];
  const side = (from === 'customer') === (mine === 'customer') ? 'mine' : 'theirs';
  return el('div', { className: `msg ${from} ${side}` },
    label && el('div', { className: 'msg-from' }, label),
    el('div', { className: 'msg-text', dir: 'auto' }, ...linkify(text)),
    el('time', { className: 'msg-time', dateTime: at }, istTime(at)));
}

// Adds only the new messages, so screen readers announce just those and the reader's
// place is kept. Follows new messages only if the reader was already at the bottom.
// mine: whose messages sit on the right, 'customer' or 'ops'.
const shown = new WeakMap();
export function renderMessages(box, messages, mine) {
  const keys = messages.map((m) => JSON.stringify([m.id, m.from, m.text]));
  const old = shown.get(box) ?? [];
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  const canAppend = old.length <= keys.length && old.every((key, i) => key === keys[i]);
  if (!canAppend) box.replaceChildren();
  const start = canAppend ? old.length : 0;
  for (let i = start; i < messages.length; i++) {
    const day = istDay(new Date(messages[i].at));
    if (i === 0 || day !== istDay(new Date(messages[i - 1].at))) {
      box.append(el('div', { className: 'msg day' }, day === istDay() ? 'Today' : dayFormat.format(new Date(messages[i].at))));
    }
    box.append(messageNode(messages[i], mine));
  }
  shown.set(box, keys);
  if (atBottom && start < messages.length) box.scrollTop = box.scrollHeight;
}
