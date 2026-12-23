import { all, one, type Row } from "./db.ts";
import { clock } from "./clock.ts";
import { TmsError, type Shipment, type TmsClient } from "./tms/client.ts";
import type { Priority } from "./tms/limiter.ts";
import type { Action } from "./agent/types.ts";
import { logEvent } from "./events.ts";
import { maskAddress } from "./agent/mask.ts";

export type WriteResult =
  | { status: "done"; shipment: Shipment | null }
  | { status: "pending" } // temporary fault: the worker keeps trying with the same key
  | { status: "failed"; code: string; message: string };

const PATH: Record<Action["kind"], string> = { reattempt: "reattempt", address: "address", prepaid: "payment-mode", rto: "rto", opt_out: "opt-out" };
const MAX_TRIES = 8;

const body = (a: Action) => {
  if (a.kind === "reattempt") return { date: a.date, slot: a.slot, note: "Agreed with customer on chat" };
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

/** Records the write in the outbox, then tries to send it. */
export async function requestWrite(conv: Row, action: Action, by: "agent" | "ops", tms: TmsClient, override = false): Promise<WriteResult> {
  // The key names the shipment, the NDR and which request this is. It is saved before the first
  // attempt, so every retry (even after a restart) reuses it. The AWB must be in it: the TMS
  // answers a reused key with the first shipment's result, whatever AWB is in the URL.
  const n = Number((await one("select count(*) as n from writes where tenant_id=$1 and ndr_id=$2 and kind=$3", [conv.tenant_id, conv.ndr_id, action.kind]))!.n) + 1;
  const row = await one(
    `insert into writes (conversation_id, tenant_id, awb, ndr_id, kind, payload, idem_key, requested_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning *`,
    [conv.id, conv.tenant_id, conv.awb, conv.ndr_id, action.kind, JSON.stringify(action), `${conv.awb}:${conv.ndr_id}:${action.kind}:${n}`, by],
  );
  if (!row) return { status: "failed", code: "ALREADY_SCHEDULED", message: "A re-attempt is already booked for this NDR" };
  return sendWrite(row, tms, "chat", override);
}

/** Sends one outbox row. Safe to call again for the same row. */
export async function sendWrite(row: Row, tms: TmsClient, priority: Priority, override = false): Promise<WriteResult> {
  const action = row.payload as Action;
  const fail = async (code: string, message: string): Promise<WriteResult> => {
    await one("update writes set status='failed', last_error=$2, attempts=attempts+1 where id=$1", [row.id, `${code}: ${message}`]);
    await logEvent(row.conversation_id, "tms", `${row.kind}_failed`, `${code}: ${message}`, false);
    return { status: "failed", code, message };
  };
  const done = async (shipment: Shipment | null, note = ""): Promise<WriteResult> => {
    await one("update writes set status='done', done_at=$2, last_error=null, attempts=attempts+1 where id=$1", [row.id, new Date(clock.now())]);
    await logEvent(row.conversation_id, "tms", `${row.kind}_written`, [describe(action), note].filter(Boolean).join(" · "), true);
    return { status: "done", shipment };
  };

  try {
    // Read before writing. Someone else (the desk, another system) may have changed the shipment,
    // or an earlier try of ours may have worked and only its reply was lost.
    const now = await tms.shipment(row.awb, priority);
    if (hasEffect(now, action)) return await done(now, "already in place");
    const blocked = whyBlocked(now, action, override);
    if (blocked) return await fail(blocked[0], blocked[1]);

    const after = await tms.write(row.awb, PATH[action.kind], body(action), row.idem_key, priority);
    // A 200 is not proof. Check that it is our shipment and that it now says what we asked for.
    if (after.awb !== row.awb || !hasEffect(after, action)) return await fail("WRONG_RESULT", "The TMS accepted the write but its reply does not match the request");
    return await done(after);
  } catch (e) {
    if (!(e instanceof TmsError)) throw e;
    if (!e.temporary) return fail(e.code, e.message);
    if (row.attempts + 1 >= MAX_TRIES) return fail("GAVE_UP", `No clear answer after ${MAX_TRIES} rounds (${e.message})`);
    const waitSec = Math.min(30 * 2 ** row.attempts, 900);
    await one("update writes set attempts=attempts+1, last_error=$2, next_try_at=now() + make_interval(secs => $3) where id=$1", [row.id, `${e.code}: ${e.message}`, waitSec]);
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
  if (s.next_attempt && !override && (a.kind === "reattempt" || a.kind === "rto"))
    return ["ALREADY_SCHEDULED", `Already booked for ${s.next_attempt.date} ${s.next_attempt.slot}`];
  return null;
}

export const dueWrites = () => all("select * from writes where status='pending' and next_try_at <= now() order by id limit 20");
