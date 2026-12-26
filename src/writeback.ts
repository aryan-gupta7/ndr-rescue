import { all, one, type Row } from "./db.ts";
import { clock, dateProblem, offsetOf } from "./clock.ts";
import { TmsError, type Shipment, type TmsClient } from "./tms/client.ts";
import { sleep, type Priority } from "./tms/limiter.ts";
import type { Action } from "./agent/types.ts";
import { logEvent } from "./events.ts";
import { maskAddress } from "./agent/mask.ts";

export type WriteResult =
  | { status: "done"; shipment: Shipment | null }
  | { status: "cancelled" } // the customer or the desk stopped it between two tries
  | { status: "pending" } // temporary fault: the worker keeps trying with the same key
  | { status: "failed"; code: string; message: string };

const PATH: Record<Action["kind"], string> = { reattempt: "reattempt", address: "address", prepaid: "payment-mode", rto: "rto", opt_out: "opt-out" };
const MAX_TRIES = 8;
/** How long a customer or the desk waits for the TMS before we say "not confirmed yet" and carry on in the background. */
const WAIT_MS = 25_000;

const body = (a: Action, by: string) => {
  if (a.kind === "reattempt") return { date: a.date, slot: a.slot, note: by === "ops" ? "Booked by the desk" : "Agreed with customer on chat" };
  if (a.kind === "address") return { line1: a.line1, landmark: a.landmark, city: a.city, pincode: a.pincode };
  if (a.kind === "prepaid") return { mode: "prepaid" };
  if (a.kind === "rto") return { reason: a.reason };
  return {};
};

export const describe = (a: Action) => {
  if (a.kind === "reattempt") return `${a.date} ${a.slot}`;
  if (a.kind === "address") return maskAddress(a.line1, a.city, a.pincode);
  if (a.kind === "rto") return a.reason;
  return "";
};

/** When the retry worker next has something to do (ms). Kept in memory so an idle service leaves the database asleep. 0 = look once at start-up. */
let retryAt = 0;
export const retriesDue = () => Date.now() >= retryAt;
const retryBy = (ms: number) => (retryAt = Math.min(retryAt, ms));
export async function planRetries() {
  retryAt = Infinity; // a write that starts during the query below lowers it again
  const r = await one("select min(next_try_at) as at from writes where status='pending'");
  if (r?.at) retryBy(Math.max(+new Date(r.at), Date.now() + 5000));
}

/** Records the write in the outbox, then tries to send it. */
export async function requestWrite(conv: Row, action: Action, by: "agent" | "ops", tms: TmsClient, o: { override?: boolean; onSaved?: () => Promise<unknown>; stop?: () => boolean } = {}): Promise<WriteResult> {
  // The key names the shipment, the NDR and which request this is. It is saved before the first
  // attempt, so every retry (even after a restart) reuses it. The AWB must be in it: the TMS
  // answers a reused key with the first shipment's result, whatever AWB is in the URL.
  const n = Number((await one("select count(*) as n from writes where tenant_id=$1 and ndr_id=$2 and kind=$3", [conv.tenant_id, conv.ndr_id, action.kind]))!.n) + 1;
  const row = await one(
    `insert into writes (conversation_id, tenant_id, awb, ndr_id, kind, payload, idem_key, requested_by, override)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing returning *`,
    [conv.id, conv.tenant_id, conv.awb, conv.ndr_id, action.kind, JSON.stringify(action), `${conv.awb}:${conv.ndr_id}:${action.kind}:${n}`, by, o.override ?? false],
  );
  if (!row) return { status: "failed", code: "ALREADY_SCHEDULED", message: "A re-attempt is already booked for this NDR" };
  retryBy(Date.now() + 60_000); // in case this process fails before it has an answer
  await o.onSaved?.(); // the yes is now safe in the outbox
  return sendWrite(row, tms, "chat", o.stop);
}

/** Sends one outbox row. Safe to call again for the same row. */
export async function sendWrite(row: Row, tms: TmsClient, priority: Priority, stop?: () => boolean): Promise<WriteResult> {
  const action = row.payload as Action;
  const until = Date.now() + WAIT_MS;
  // "unknown" keeps the one-booking index in force, because the write may have landed.
  const fail = async (code: string, message: string, status = "failed"): Promise<WriteResult> => {
    await one("update writes set status=$3, last_error=$2, attempts=attempts+1 where id=$1", [row.id, `${code}: ${message}`, status]);
    await logEvent(row.conversation_id, "tms", `${row.kind}_${status}`, `${code}: ${message}`, false);
    return { status: "failed", code, message };
  };
  const done = async (shipment: Shipment | null, note = ""): Promise<WriteResult> => {
    await one("update writes set status='done', done_at=$2, last_error=null, attempts=attempts+1 where id=$1", [row.id, new Date(clock.now())]);
    await logEvent(row.conversation_id, "tms", `${row.kind}_written`, [describe(action), note].filter(Boolean).join(" · "), true);
    return { status: "done", shipment };
  };

  try {
    for (let i = 0; ; i++) {
      // Read before every try. Someone else (the desk, another system) may have changed the shipment,
      // or our last try may have worked and only its reply was lost.
      const now = await tms.shipment(row.awb, priority, until);
      if (hasEffect(now, action)) return await done(now, i || row.attempts ? "found in place on re-read" : "already in place");
      if (i && stop?.()) {
        await one("update writes set status='cancelled', last_error='Customer changed their mind' where id=$1", [row.id]);
        await logEvent(row.conversation_id, "system", `${row.kind}_cancelled`, "Customer changed their mind");
        return { status: "cancelled" };
      }
      const blocked = whyBlocked(now, action, row.override);
      if (blocked) return await fail(blocked[0], blocked[1]);
      try {
        const after = await tms.write(row.awb, PATH[action.kind], body(action, row.requested_by), row.idem_key, priority, until, true);
        // A 200 is not proof. Check that it is our shipment and that it now says what we asked for.
        if (after.awb === row.awb && hasEffect(after, action)) return await done(after);
        const check = await tms.shipment(row.awb, priority, until);
        if (hasEffect(check, action)) return await done(check, "confirmed on re-read");
        if (action.kind === "opt_out") throw new TmsError("WRONG_RESULT", "The TMS accepted the opt-out but the shipment does not show it", 200, true); // keep trying
        return await fail("WRONG_RESULT", "The TMS accepted the write but the shipment does not show it", "unknown");
      } catch (e) {
        const pause = tms.backoff(i);
        if (!(e instanceof TmsError) || !e.temporary || Date.now() + pause >= until) throw e;
        await sleep(pause);
      }
    }
  } catch (e) {
    if (!(e instanceof TmsError)) throw e;
    if (!e.temporary) return fail(e.code, e.message);
    // An opt-out is a legal duty, so we never stop trying to deliver it.
    if (row.attempts + 1 >= MAX_TRIES && row.kind !== "opt_out") return fail("GAVE_UP", `No clear answer after ${MAX_TRIES} rounds (${e.message})`, "unknown");
    const waitSec = Math.min(5 * 2 ** Math.min(row.attempts, 10), 900);
    await one("update writes set attempts=attempts+1, last_error=$2, next_try_at=now() + make_interval(secs => $3) where id=$1", [row.id, `${e.code}: ${e.message}`, waitSec]);
    retryBy(Date.now() + waitSec * 1000);
    await logEvent(row.conversation_id, "tms", `${row.kind}_retrying`, e.message, null);
    return { status: "pending" };
  }
}

function hasEffect(s: Shipment, a: Action): boolean {
  if (a.kind === "reattempt") return s.status === "REATTEMPT_SCHEDULED" && s.next_attempt?.date === a.date && s.next_attempt.slot === a.slot;
  if (a.kind === "address") return s.address.line1 === a.line1 && (s.address.landmark ?? "") === a.landmark && s.address.pincode === a.pincode;
  if (a.kind === "prepaid") return s.payment_mode.startsWith("PREPAID");
  if (a.kind === "rto") return s.status.startsWith("RTO");
  return s.opted_out;
}

function whyBlocked(s: Shipment, a: Action, override: boolean): [string, string] | null {
  if (a.kind === "opt_out") return null;
  if (s.opted_out) return ["OPTED_OUT", "Customer has opted out"];
  // The TMS itself accepts all of these, so the check has to be ours.
  if (s.status.startsWith("RTO")) return ["IN_RTO", "Shipment is already going back to the brand"];
  if (s.status === "DELIVERED") return ["DELIVERED", "Shipment is already delivered"];
  if (a.kind === "reattempt" && dateProblem(a.date, a.slot)) return ["SLOT_PASSED", `${a.date} ${a.slot} can no longer be booked`];
  // A slot in the past is the failed attempt this NDR is about, not a live booking.
  const days = s.next_attempt ? offsetOf(s.next_attempt.date) : -1;
  const failedToday = s.status === "NDR" && days === 0;
  if (s.next_attempt && days >= 0 && !failedToday && !override && (a.kind === "reattempt" || a.kind === "rto"))
    return ["ALREADY_SCHEDULED", `Already booked for ${s.next_attempt.date} ${s.next_attempt.slot}`];
  return null;
}

/** Stops bookings that are still waiting to be sent. The next write reads the shipment first, in case one had landed. */
export async function cancelPending(conversationId: string, why: string): Promise<number> {
  const rows = await all("update writes set status='cancelled', last_error=$2 where conversation_id=$1 and status='pending' and kind<>'opt_out' returning kind", [conversationId, why]);
  for (const r of rows) await logEvent(conversationId, "system", `${r.kind}_cancelled`, why);
  return rows.length;
}

export const dueWrites = () => all("select * from writes where status='pending' and next_try_at <= now() order by id limit 20");
