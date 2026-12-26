import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterWrite, decide, opening, resume, SOFT_HANDOVER, type Facts, type PinCheck } from "./agent/decide.ts";
import { say } from "./agent/copy.ts";
import { newState, LANGS, type Action, type Lang, type State } from "./agent/types.ts";
import { understand } from "./agent/understand.ts";
import { llmUsage } from "./agent/llm.ts";
import { readByRules } from "./agent/rules.ts";
import { brandFor, shortestWait } from "./brands.ts";
import { clock, istDate } from "./clock.ts";
import { all, one, type Row } from "./db.ts";
import { logEvent } from "./events.ts";
import { tmsFor } from "./tenants.ts";
import { TmsError, type Ndr, type Shipment } from "./tms/client.ts";
import type { Priority } from "./tms/limiter.ts";
import { cancelPending, dueWrites, planRetries, requestWrite, sendWrite, type WriteResult } from "./writeback.ts";

const now = () => new Date(clock.now());
const load = (id: string) => one("select * from conversations where id=$1", [id]) as Promise<Row>;

// One message at a time per conversation, so two quick messages cannot both act.
const queues = new Map<string, Promise<unknown>>();
export function inOrder<T>(id: string, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(id) ?? Promise.resolve()).then(job, job);
  const settled = run.catch(() => {});
  queues.set(id, settled);
  settled.then(() => queues.get(id) === settled && queues.delete(id));
  return run;
}

// ---- Creating conversations ---------------------------------------------------------------------

/** STOP covers every shipment to the same phone. Sandbox-made NDRs all share one phone, so for those it covers one shipment. */
function customerKey(n: Ndr): string {
  const who = /^NDRS[0-9A-F]{8}$/.test(n.ndr_id) ? `${n.customer.phone}:${n.awb}` : n.customer.phone;
  return createHash("sha256").update(who).digest("hex").slice(0, 24);
}

// In the pilot pack, every customer in these cities with a language on file has this one. In the other three it is English.
const CITY_LANG: Record<string, Lang> = { Chennai: "ta", Coimbatore: "ta", Delhi: "hi", Mumbai: "hi", Patna: "hi", Lucknow: "hi", Jaipur: "hi" };

function firstLang(n: Ndr): Lang {
  const l = n.customer.preferred_language;
  if (LANGS.includes(l as Lang)) return l as Lang;
  return CITY_LANG[n.address.city] ?? "en";
}

/** Adds an NDR once. Returns the conversation, new or existing. */
export async function addNdr(tenant: string, n: Ndr, source: "live" | "demo" | "eval"): Promise<{ conv: Row; isNew: boolean }> {
  const row = await one(
    `insert into conversations (id, token, tenant_id, source, ndr_id, awb, brand, reason_code, courier_remark, attempt_no, attempted_at,
       cod_amount, item, customer_name, phone, customer_key, line1, landmark, city, pincode, lang, state, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
     on conflict (tenant_id, ndr_id) do nothing returning *`,
    [randomUUID(), randomBytes(18).toString("base64url"), tenant, source, n.ndr_id, n.awb, n.brand, n.reason_code, n.courier_remark ?? "", n.attempt_no, n.attempted_at,
      n.cod_amount, n.items?.[0]?.name ?? "order", n.customer.name, n.customer.phone, customerKey(n), n.address.line1, n.address.landmark ?? "", n.address.city, n.address.pincode,
      firstLang(n), JSON.stringify(newState()), now()],
  );
  if (row) {
    await logEvent(row.id, "tms", "ndr_received", `${n.reason_code}, attempt ${n.attempt_no}`);
    return { conv: row, isNew: true };
  }
  return { conv: (await one("select * from conversations where tenant_id=$1 and ndr_id=$2", [tenant, n.ndr_id]))!, isNew: false };
}

export const hasOptedOut = async (c: Row) => !!(await one("select 1 from opt_outs where tenant_id=$1 and customer_key=$2", [c.tenant_id, c.customer_key]));

// ---- Sending ------------------------------------------------------------------------------------

/**
 * The only way a message reaches a customer. The opt-out check lives here so that no caller can skip it.
 * `final` is used once: to confirm the opt-out itself.
 */
export async function send(c: Row, sender: "agent" | "ops", text: string, final = false, clientId: string | null = null): Promise<string | null> {
  if (!text) return null;
  if (!final && (await hasOptedOut(c))) {
    await logEvent(c.id, "system", "message_blocked", "Customer has opted out", false);
    return null;
  }
  await one("insert into messages (conversation_id, sender, text, at, client_id) values ($1,$2,$3,$4,$5) on conflict do nothing", [c.id, sender, text, now(), clientId]);
  await one("update conversations set last_message_at=$2, waiting_since=$2 where id=$1", [c.id, now()]);
  chaseAt = Math.min(chaseAt, clock.now() + shortestWait() * 60_000);
  return text;
}

const facts = (c: Row): Facts => ({ reason: c.reason_code, remark: c.courier_remark, brand: brandFor(c.brand).displayName, item: c.item, city: c.city, line1: c.line1, pincode: c.pincode, prepaidAllowed: brandFor(c.brand).prepaid, cod: Number(c.cod_amount) });

export async function openConversation(id: string): Promise<string[]> {
  const c = await load(id);
  if (await hasOptedOut(c)) {
    await setStatus(id, "opted_out", "opt_out");
    return [];
  }
  await one("update conversations set status='open', outcome=null, controlled_by='agent', attention_reason=null, resolved_at=null, reminder_sent_at=null, state=$2, opened_at=coalesce(opened_at,$3) where id=$1", [id, JSON.stringify(newState()), now()]);
  await logEvent(id, "agent", "chat_opened", `Language: ${c.lang}`);
  const text = await send(c, "agent", opening(facts(c), c.lang));
  return text ? [text] : [];
}

/** Opted out is final: nothing that finishes later may move a chat out of it. */
async function setStatus(id: string, status: string, outcome: string | null, attention: string | null = null) {
  const ended = ["rescued", "rto", "opted_out", "closed"].includes(status);
  await one("update conversations set status=$2, outcome=coalesce($3,outcome), attention_reason=$4, resolved_at=case when $5 then coalesce(resolved_at,$6) else resolved_at end where id=$1 and (status<>'opted_out' or $2='opted_out')", [id, status, outcome, attention, ended, now()]);
}

export async function toOps(id: string, why: string) {
  await setStatus(id, "needs_ops", null, why);
  await logEvent(id, "agent", "handed_to_desk", why);
}

// ---- Handling a customer message ----------------------------------------------------------------

/** Saves the message, acts on it (including the TMS write), and returns what we replied. */
export function handleMessage(id: string, text: string, clientId: string | null = null): Promise<string[]> {
  // The browser re-sent a message we are still working on: it is not a new word from the customer.
  const key = clientId && `${id}:${clientId}`, repeat = !!key && underWay.has(key);
  if (key) underWay.add(key);
  waiting.set(id, [...(waiting.get(id) ?? []), repeat ? "" : text]);
  return inOrder(id, async () => {
    const rest = (waiting.get(id) ?? []).slice(1);
    if (rest.length) waiting.set(id, rest);
    else waiting.delete(id);
    return handle(id, text, clientId).finally(() => key && !repeat && underWay.delete(key));
  });
}
const underWay = new Set<string>();

/** Texts that arrived while an earlier one was still being read. "Yes", then "no wait, Tuesday" must not book the yes. */
const waiting = new Map<string, string[]>();
/** Chats where someone at the desk has just clicked "take over". */
export const deskTaking = new Set<string>();
const takenBack = (id: string, a: Action) => (waiting.get(id) ?? []).some((t) => {
  const r = readByRules(t);
  const otherTime = a.kind !== "reattempt" ? r.dayOffset !== null || !!r.slot : (r.dayOffset !== null && istDate(r.dayOffset) !== a.date) || (!!r.slot && r.slot !== a.slot);
  return r.optOut || r.human || r.no || r.doubt || (!!r.cancel && a.kind !== "rto") || r.dayRefused || otherTime || (a.kind === "rto" && r.wantsDelivery);
});

async function handle(id: string, text: string, clientId: string | null): Promise<string[]> {
  let c = await load(id);
  // Browsers can re-send a POST by themselves when the connection drops. The same client id counts once.
  const saved = await one("insert into messages (conversation_id, sender, text, at, client_id) values ($1,'customer',$2,$3,$4) on conflict do nothing returning id", [id, text, now(), clientId]);
  if (!saved) return [];
  await one("update conversations set last_message_at=$2, first_reply_at=coalesce(first_reply_at,$2), waiting_since=null where id=$1", [id, now()]);
  if (await hasOptedOut(c)) return [];
  if ((c.state as State).booked) {
    await syncShipment(id, "chat"); // someone may have moved or cancelled the booking since
    c = await load(id);
    if (c.status === "opted_out") return [];
  }
  let deskHasIt = c.controlled_by === "ops" || c.status === "needs_ops";

  const state = c.state as State;
  const { reading, by, costInr } = await understand(text, state, { customerName: c.customer_name, reason: c.reason_code, localOnly: deskHasIt });
  if (costInr) await one("insert into llm_days (day, tokens) values ($1,$2) on conflict (day) do update set tokens=greatest(llm_days.tokens, excluded.tokens)", [llmUsage.day, llmUsage.today]);
  const lang: Lang = reading.lang ?? c.lang;
  if (lang !== c.lang || costInr) {
    if (lang !== c.lang) await logEvent(id, "agent", "language_changed", `${c.lang} to ${lang}`);
    await one("update conversations set lang=$2, llm_cost_inr=llm_cost_inr+$3 where id=$1", [id, lang, costInr]);
    c = await load(id);
  }

  // Nobody at the desk has picked this up yet and the customer is back with something we can use: carry on.
  const usable = !reading.human && !reading.abuse && (reading.dayOffset !== null || reading.slot !== null || !!reading.line1 || !!reading.landmark || !!reading.pincode || reading.wantsDelivery || reading.prepaid || !!reading.cancel);
  if (deskHasIt && usable && c.controlled_by === "agent" && Object.values(SOFT_HANDOVER).includes(c.attention_reason)) {
    deskHasIt = false;
    state.confused = 0;
    await setStatus(id, "open", null);
    await logEvent(id, "agent", "taken_back", "Customer returned with an answer");
  }

  // The desk has this chat, so the agent stays quiet. STOP still works.
  if (deskHasIt && !reading.optOut) {
    await one("update conversations set attention_reason=coalesce(attention_reason,'Customer replied') where id=$1", [id]);
    return [];
  }
  if (c.status === "rto" && !reading.optOut) {
    if (reading.thanks || reading.yes) return keep(await send(c, "agent", say("welcome", lang)));
    await toOps(id, "Customer wrote after the return was confirmed");
    return keep(await send(c, "agent", say("handover", lang)));
  }

  // A confirmed write is still on its way to the TMS, and the customer now says something else: stop it.
  // If it had landed after all, the next write reads the shipment first and finds it.
  const inFlight = await writeInFlight(id);
  if (inFlight && !reading.optOut) {
    const p = inFlight.payload as Action;
    const other = (p.kind !== "rto" && !!reading.cancel) || (p.kind === "rto" && !reading.yes && (reading.wantsDelivery || reading.prepaid || reading.dayOffset !== null || !!reading.slot)) ||
      (p.kind === "address" && !!(reading.line1 || reading.landmark || reading.pincode)) || reading.dayRefused || (reading.no && !reading.yes) || (p.kind === "reattempt" && ((reading.dayOffset !== null && istDate(reading.dayOffset) !== p.date) || (!!reading.slot && reading.slot !== p.slot)));
    if (other) await cancelPending(id, "Customer changed their mind");
  }
  // Otherwise don't start a second one.
  if (!reading.optOut && !reading.human && (await writeInFlight(id))) return keep(await send(c, "agent", say("write_delayed", lang)));

  const f = facts(c);
  const pin = await checkPincode(c, reading.pincode);
  const d = decide(state, reading, f, lang, pin);
  if (d.action && d.action.kind !== "opt_out") {
    // Reading can take seconds. Has the customer or the desk moved on since?
    if (takenBack(id, d.action)) {
      await logEvent(id, "agent", "message_read", "Not acted on: the customer has already written something else");
      return [];
    }
    if (deskTaking.has(id)) return []; // the takeover is next in the queue
  }
  await logEvent(id, "agent", "message_read", `Read by ${by}${d.action ? `, confirmed: ${d.action.kind}` : d.state.pending ? `, read back: ${d.state.pending.kind}` : ""}`);
  if (!d.action) await saveState(id, d.state);

  if (d.action?.kind === "opt_out") return optOut(c, d.action, d.replies[0]!);
  if (d.end === "handover") {
    await toOps(id, d.why!);
  } else if (d.end === "abuse") {
    await setStatus(id, "closed", "abuse");
    await logEvent(id, "agent", "closed_politely", "Abusive message");
  } else if (c.status === "closed") {
    await setStatus(id, "open", null); // came back after a polite close
  }
  if (d.action) return act(c, d.state, d.action, lang);

  const sent: string[] = [];
  for (const r of d.replies) sent.push(...keep(await send(c, "agent", r)));
  return sent;
}

const writeInFlight = (id: string) => one("select payload from writes where conversation_id=$1 and status='pending'", [id]);
const keep = (t: string | null) => (t ? [t] : []);
const saveState = (id: string, s: State) => one("update conversations set state=$2 where id=$1", [id, JSON.stringify(s)]);

async function checkPincode(c: Row, pincode: string | null): Promise<PinCheck> {
  if (!pincode) return null;
  if (!/^[1-9]\d{5}$/.test(pincode)) return "bad_format";
  try {
    const p = await (await tmsFor(c.tenant_id)).pincode(pincode, Date.now() + 8000);
    return !p.valid ? "bad_format" : p.serviceable ? "ok" : "not_served";
  } catch {
    return "ok"; // lookup is down: the address write checks the pincode again
  }
}

async function optOut(c: Row, action: Action, text: string): Promise<string[]> {
  // Our own block goes in first, so nothing can be sent even if the TMS is down.
  await one("insert into opt_outs (tenant_id, customer_key) values ($1,$2) on conflict do nothing", [c.tenant_id, c.customer_key]);
  await cancelPending(c.id, "Customer opted out");
  await setStatus(c.id, "opted_out", "opt_out");
  await logEvent(c.id, "agent", "opted_out", "Customer asked us to stop", true);
  await one("update conversations set status='opted_out', outcome='opt_out', attention_reason=null where tenant_id=$1 and customer_key=$2 and status in ('open','needs_ops','backlog')", [c.tenant_id, c.customer_key]);
  const sent = await send(c, "agent", text, true);
  const r = await requestWrite(c, action, "agent", await tmsFor(c.tenant_id));
  if (r.status === "failed") await optOutFailed(c.id, r.message);
  return keep(sent);
}

const optOutFailed = (id: string, why: string) => one("update conversations set attention_reason=$2 where id=$1", [id, `Opt-out not saved in TMS: ${why}`]);

async function act(c: Row, s: State, action: Action, lang: Lang): Promise<string[]> {
  const result = await requestWrite(c, action, "agent", await tmsFor(c.tenant_id), { onSaved: () => saveState(c.id, s), stop: () => takenBack(c.id, action) || deskTaking.has(c.id) });
  return keep(await finish(c, s, action, lang, result));
}

/** Turns a write result into a status and one honest message. Also used by the retry worker. */
async function finish(c: Row, s: State, action: Action, lang: Lang, result: WriteResult): Promise<string | null> {
  s.pending = null;
  if (result.status === "cancelled") return null; // their next message is already in the queue
  if (result.status === "done") {
    const text = afterWrite(s, action, facts(c), lang, result.shipment?.payment_link ?? "");
    await saveState(c.id, s);
    await applyOutcome(c.id, action);
    return send(c, "agent", text);
  }
  if (result.status === "pending") return send(c, "agent", say("write_delayed", lang));
  if (action.kind === "address" && ["NOT_SERVICEABLE", "BAD_PINCODE"].includes(result.code)) {
    s.draft.pincode = undefined;
    s.asking = "pincode";
    await saveState(c.id, s);
    return send(c, "agent", say(result.code === "BAD_PINCODE" ? "pin_format" : "pin_not_served", lang, { pincode: action.pincode }));
  }
  if (result.code === "OPTED_OUT") {
    await one("insert into opt_outs (tenant_id, customer_key) values ($1,$2) on conflict do nothing", [c.tenant_id, c.customer_key]);
    await setStatus(c.id, "opted_out", "opt_out");
    return null;
  }
  if (result.code === "SLOT_PASSED") {
    s.draft = {};
    const d = resume(facts(c), lang, s);
    await saveState(c.id, { ...d.state, asking: "when" });
    return send(c, "agent", `${say("bad_slot_over", lang)} ${d.replies[0]}`);
  }
  await saveState(c.id, s);
  if (c.controlled_by === "ops") {
    await one("update conversations set attention_reason=$2 where id=$1", [c.id, `TMS write failed: ${result.message}`]);
    return null;
  }
  await toOps(c.id, `TMS write failed: ${result.message}`);
  return send(c, "agent", say("handover", lang));
}

export async function applyOutcome(id: string, a: Action) {
  if (a.kind === "reattempt") {
    await one("update conversations set scheduled_date=$2, scheduled_slot=$3 where id=$1", [id, a.date, a.slot]);
    // Keep "address_update" or "prepaid" as the outcome when that is what made the delivery possible.
    const prior = await one("select kind from writes where conversation_id=$1 and status='done' and kind in ('address','prepaid') order by id desc limit 1", [id]);
    await setStatus(id, "rescued", prior ? (prior.kind === "address" ? "address_update" : "prepaid") : "reattempt");
  } else if (a.kind === "address") {
    await one("update conversations set outcome='address_update', line1=$2, landmark=$3, city=$4, pincode=$5 where id=$1", [id, a.line1, a.landmark, a.city, a.pincode]);
  } else if (a.kind === "prepaid") {
    await one("update conversations set outcome='prepaid' where id=$1", [id]);
  } else if (a.kind === "rto") {
    await one("update conversations set scheduled_date=null, scheduled_slot=null where id=$1", [id]);
    await setStatus(id, "rto", "rto");
  }
}

// ---- Background work ----------------------------------------------------------------------------

/** Writes that hit a temporary fault. Same row, same key. Run side by side, so one slow TMS key does not hold up the rest. */
export async function retryWrites() {
  await Promise.all((await dueWrites()).map((w) =>
    inOrder(w.conversation_id, async () => {
      const row = await one("select * from writes where id=$1 and status='pending'", [w.id]);
      if (!row) return;
      const c = await load(w.conversation_id);
      const result = await sendWrite(row, await tmsFor(row.tenant_id), "chat"); // a customer said yes to this, so it does not queue behind polling
      if (result.status === "pending" || result.status === "cancelled") return; // the customer already knows it is delayed
      if (result.status === "failed" && row.kind === "opt_out") await optOutFailed(c.id, result.message);
      else if (row.requested_by === "ops") {
        if (result.status === "done") await deskWrote(c, row.payload, result.shipment?.payment_link ?? "");
        else await one("update conversations set attention_reason=$2 where id=$1", [c.id, `TMS write failed: ${result.message}`]);
      } else if (row.kind !== "opt_out") {
        await finish(c, c.state, row.payload, c.lang, result);
      }
    })));
  await planRetries();
}

/** After a desk write reached the TMS: update the chat, and tell the customer about a booking or a return. */
export async function deskWrote(c: Row, a: Action, link = "") {
  await applyOutcome(c.id, a);
  const s: State = { ...c.state, pending: null };
  const full = afterWrite(s, a, facts(c), c.lang, link);
  const text = a.kind === "address" ? say("done_address", c.lang) : a.kind === "prepaid" ? say("done_prepaid", c.lang, { link }) : full;
  if (a.kind === "address" || a.kind === "prepaid") s.asking = null; // the desk is talking, so the agent asks nothing
  await one("update conversations set attention_reason=null, state=$2 where id=$1", [c.id, JSON.stringify(s)]);
  if (c.opened_at) await send(c, "agent", text);
}

// ---- Changes made in the TMS by others -----------------------------------------------------------

const seenShipments = new Map<string, { at: number; s: Shipment | null }>();
const FRESH_MS = 30_000;

/** The last shipment we read for this chat, for the console timeline. Starts a new read when that is old. Never makes the desk wait. */
export function shipmentFor(c: Row): Shipment | null {
  const hit = seenShipments.get(c.id);
  if (!hit || Date.now() - hit.at > FRESH_MS) {
    if (seenShipments.size > 500) seenShipments.clear();
    seenShipments.set(c.id, { at: Date.now(), s: hit?.s ?? null });
    inOrder(c.id, () => syncShipment(c.id, "chat")).catch((e) => console.error("shipment not read:", e.message));
  }
  return hit?.s ?? null;
}

/** Reads the shipment and brings the chat in line with it. Call inside the chat's queue. */
export async function syncShipment(id: string, priority: Priority): Promise<void> {
  const c = await load(id);
  if (await writeInFlight(id)) return;
  let s: Shipment;
  try {
    s = await (await tmsFor(c.tenant_id)).shipment(c.awb, priority, Date.now() + 8000);
  } catch (e) {
    if (e instanceof TmsError) return; // keep what we know
    throw e;
  }
  seenShipments.set(id, { at: Date.now(), s });
  const changed = (what: string) => logEvent(id, "tms", "changed_outside", what);
  if (s.opted_out && c.status !== "opted_out") {
    await one("insert into opt_outs (tenant_id, customer_key) values ($1,$2) on conflict do nothing", [c.tenant_id, c.customer_key]);
    await setStatus(id, "opted_out", "opt_out");
    return void (await changed("Customer opted out"));
  }
  if (["opted_out", "backlog"].includes(c.status)) return;
  if (s.status.startsWith("RTO")) {
    if (c.status === "rto") return;
    await setStatus(id, "rto", "rto");
    return void (await changed("The parcel is going back to the brand"));
  }
  const n = s.status === "REATTEMPT_SCHEDULED" ? s.next_attempt : null;
  if (n && (n.date !== c.scheduled_date || n.slot !== c.scheduled_slot)) {
    const state: State = { ...c.state, pending: null, asking: null, booked: true, draft: { date: n.date, slot: n.slot } };
    await one("update conversations set scheduled_date=$2, scheduled_slot=$3, state=$4 where id=$1", [id, n.date, n.slot, JSON.stringify(state)]);
    await changed(`Booked for ${n.date} ${n.slot}`);
  }
}

/** The desk gives the chat back: drop old read-backs and ask afresh, so an "ok" meant for the desk books nothing. */
export async function giveBack(id: string) {
  const c = await load(id);
  await one("update conversations set controlled_by='agent', attention_reason=null, status=case when status in ('with_ops','needs_ops') then 'open' else status end where id=$1", [id]);
  await logEvent(id, "ops", "given_back_to_agent");
  if (!["with_ops", "needs_ops", "open"].includes(c.status) || c.state.booked) return;
  const d = resume(facts(c), c.lang, c.state);
  await saveState(id, d.state);
  await send(c, "agent", d.replies[0]!);
}

/** Before a reminder, make sure the parcel still needs one. Deliveries and bookings can happen outside this app. */
async function stillWaiting(c: Row): Promise<boolean> {
  const s = await (await tmsFor(c.tenant_id)).shipment(c.awb, "background");
  if (s.status === "NDR" && !s.next_attempt && !s.opted_out) return true;
  if (s.opted_out) await one("insert into opt_outs (tenant_id, customer_key) values ($1,$2) on conflict do nothing", [c.tenant_id, c.customer_key]);
  await setStatus(c.id, s.opted_out ? "opted_out" : "closed", s.opted_out ? "opt_out" : null);
  await logEvent(c.id, "tms", "changed_outside", `Status is now ${s.opted_out ? "opted out" : s.status}`);
  return false;
}

/** When the next reminder or handover may be due (ms). In memory, for the same reason as the retries. */
let chaseAt = 0;
export const chaseDue = () => clock.now() >= chaseAt;
async function planChase() {
  chaseAt = Infinity;
  const r = await one("select min(waiting_since) as at from conversations where status='open' and controlled_by='agent'");
  if (r?.at) chaseAt = Math.min(chaseAt, Math.max(+new Date(r.at) + shortestWait() * 60_000, clock.now() + 60_000));
}

/** One reminder, then the desk. */
export async function chaseSilent() {
  const ago = (min: number) => new Date(clock.now() - min * 60_000);
  const quiet = await all("select id from conversations where status='open' and controlled_by='agent' and waiting_since <= $1 order by waiting_since", [ago(shortestWait())]);
  for (const { id } of quiet) {
    await inOrder(id, async () => {
      const c = await load(id);
      if (c.status !== "open" || c.controlled_by !== "agent" || !c.waiting_since || (await writeInFlight(id))) return;
      const brand = brandFor(c.brand);
      if (!c.reminder_sent_at) {
        if (c.waiting_since > ago(brand.reminderAfterMin)) return;
        if (!(await stillWaiting(c))) return;
        await one("update conversations set reminder_sent_at=$2 where id=$1", [id, now()]);
        await logEvent(id, "agent", "reminder_sent");
        await send(c, "agent", say("reminder", c.lang, { brand: brand.displayName, item: c.item }));
      } else if (c.waiting_since <= ago(brand.handoverAfterMin)) {
        if (!c.first_reply_at) await one("update conversations set outcome='no_reply' where id=$1", [id]);
        await toOps(id, SOFT_HANDOVER.silent);
      }
    }).catch((e) => console.error("reminder check failed:", e.message)); // the next round tries again
  }
  await planChase();
}
