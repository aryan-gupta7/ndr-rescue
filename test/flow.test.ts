import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { parseBrands } from "../src/brands.ts";
import { clock } from "../src/clock.ts";
import { all, closeDb, one } from "../src/db.ts";
import { addNdr, chaseSilent, handleMessage, openConversation, retryWrites } from "../src/orchestrator.ts";
import { requestWrite } from "../src/writeback.ts";
import { tmsFor } from "../src/tenants.ts";
import { MONDAY, world } from "./setup.ts";

let w: Awaited<ReturnType<typeof world>>;
before(async () => { w = await world(); });
after(async () => { w.tms.stop(); await closeDb(); });
const conv = (id: string) => one("select * from conversations where id=$1", [id]) as Promise<any>;

test("books a slot only after a yes", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow evening please");
  assert.equal(w.writes(c.awb).length, 0);
  const [reply] = await handleMessage(c.id, "yes");
  assert.match(reply!, /booked for tomorrow \(Tuesday 22 December\), evening/);
  assert.deepEqual(w.writes(c.awb).map((x) => [x.action, x.body.date, x.body.slot]), [["reattempt", "2026-12-22", "evening"]]);
  assert.equal((await conv(c.id)).status, "rescued");
});

for (const maybe of ["not sure yet", "ok let me check with my wife", "haan shayad, soch ke batata hoon", "will confirm later"])
  test(`"${maybe}" is not a yes`, async () => {
    const c = await w.chat();
    await handleMessage(c.id, "tomorrow evening");
    await handleMessage(c.id, maybe);
    assert.equal(w.writes(c.awb).length, 0);
  });

test("a yes that changes the slot is read back again", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  await handleMessage(c.id, "yes but evening instead");
  assert.equal(w.writes(c.awb).length, 0);
  await handleMessage(c.id, "yes");
  assert.equal(w.writes(c.awb)[0]!.body.slot, "evening");
});

test("a change after booking goes to the desk and is never booked twice", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  await handleMessage(c.id, "yes");
  await handleMessage(c.id, "actually come day after tomorrow evening");
  await handleMessage(c.id, "yes");
  assert.equal(w.writes(c.awb, "reattempt").length, 1);
  assert.equal((await conv(c.id)).status, "needs_ops");
});

test("two quick yeses book once", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  await Promise.all([handleMessage(c.id, "yes"), handleMessage(c.id, "yes")]);
  assert.equal(w.writes(c.awb).length, 1);
});

test("a message re-sent by the browser counts once", async () => {
  const c = await w.chat();
  await Promise.all([1, 2, 3].map(() => handleMessage(c.id, "tomorrow morning", "same-id-123")));
  assert.equal((await all("select 1 from messages where conversation_id=$1 and sender='customer'", [c.id])).length, 1);
});

test("the database refuses a second agent booking for one NDR", async () => {
  const c = await w.chat();
  const tms = await tmsFor(w.tenant);
  await requestWrite(await conv(c.id), { kind: "reattempt", date: "2026-12-22", slot: "morning" }, "agent", tms);
  const second = await requestWrite(await conv(c.id), { kind: "reattempt", date: "2026-12-23", slot: "evening" }, "agent", tms);
  assert.equal(second.status === "failed" && second.code, "ALREADY_SCHEDULED");
  assert.equal(w.writes(c.awb).length, 1);
});

test("does not overwrite a slot someone else booked in the TMS", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  Object.assign(w.tms.shipments.get(c.awb)!, { status: "REATTEMPT_SCHEDULED", next_attempt: { date: "2026-12-23", slot: "evening" } });
  await handleMessage(c.id, "yes");
  assert.equal(w.writes(c.awb).length, 0);
  assert.equal((await conv(c.id)).status, "needs_ops");
});

test("does not book a shipment that is already in RTO", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  w.tms.shipments.get(c.awb)!.status = "RTO_CONFIRMED";
  await handleMessage(c.id, "yes");
  assert.equal(w.writes(c.awb).length, 0);
});

test("TMS down: nothing is claimed, then the retry books once and tells the customer", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  const row = await conv(c.id);
  // A client that gives up at once, as after a long outage
  const tms = await tmsFor(w.tenant);
  const real = tms.shipment;
  const { TmsError } = await import("../src/tms/client.ts");
  tms.shipment = async () => { throw new TmsError("INTERNAL", "down", 500, true); };
  const [reply] = await handleMessage(c.id, "yes");
  assert.match(reply!, /not confirmed yet/);
  assert.equal((await conv(c.id)).status, "open");
  tms.shipment = real;
  await one("update writes set next_try_at=now() where conversation_id=$1", [row.id]);
  await retryWrites();
  await retryWrites();
  assert.equal(w.writes(c.awb).length, 1);
  assert.match((await all("select text from messages where conversation_id=$1 order by id", [c.id])).at(-1)!.text, /booked/);
});

test("Sunday and far dates are refused with other options", async () => {
  clock.now = () => Date.parse("2026-12-25T04:00:00Z"); // Friday
  const c = await w.chat();
  assert.match((await handleMessage(c.id, "day after tomorrow morning"))[0]!, /don't deliver on Sundays.*Monday 28 December/);
  clock.now = () => MONDAY;
});

test("address: asks for what is missing, checks the pincode, then asks for a slot", async () => {
  const c = await w.chat({ reason_code: "ADDRESS_ISSUE" });
  w.tms.serviceable = (p) => p !== "999999";
  await handleMessage(c.id, "House 14, 2nd Cross, Kamaraj Nagar");
  await handleMessage(c.id, "SBI ATM");
  assert.match((await handleMessage(c.id, "999999"))[0]!, /don't deliver to pincode 999999/);
  assert.match((await handleMessage(c.id, "40002"))[0]!, /40002 is not a valid pincode/);
  await handleMessage(c.id, "400021");
  assert.equal(w.writes(c.awb).length, 0);
  assert.match((await handleMessage(c.id, "yes"))[0]!, /updated.*Which day/);
  assert.deepEqual(w.writes(c.awb)[0]!.body, { line1: "House 14, 2nd Cross, Kamaraj Nagar", landmark: "SBI ATM", city: "Mumbai", pincode: "400021" });
  assert.equal((await conv(c.id)).status, "open"); // a new address alone is not a rescue
  await handleMessage(c.id, "tomorrow evening");
  await handleMessage(c.id, "yes");
  assert.equal((await conv(c.id)).status, "rescued");
  assert.equal((await conv(c.id)).outcome, "address_update");
});

test("STOP: one confirmation, written to the TMS, then silence on every shipment of that customer", async () => {
  const customer = { name: "R", phone: "9811111111", preferred_language: "en" };
  const a = await w.chat({ customer }), b = await w.chat({ customer });
  assert.equal((await handleMessage(a.id, "STOP")).length, 1);
  assert.equal(w.writes(a.awb, "opt-out").length, 1);
  assert.deepEqual(await handleMessage(a.id, "hello?"), []);
  assert.deepEqual(await handleMessage(b.id, "tomorrow morning"), []);
  const later = w.tms.add({ awb: "LATER1", reason_code: "ADDRESS_ISSUE", customer });
  const { conv: n } = await addNdr(w.tenant, later, "live");
  assert.deepEqual(await openConversation(n.id), []);
});

test("sandbox NDRs share a phone, so STOP on one does not silence another", async () => {
  const customer = { name: "T", phone: "9167021521", preferred_language: "en" };
  const a = await w.chat({ ndr_id: "NDRS52FE57AC", customer }), b = await w.chat({ ndr_id: "NDRS9FA23E78", customer });
  await handleMessage(a.id, "STOP");
  assert.equal((await handleMessage(b.id, "tomorrow morning")).length, 1);
});

test("silence: one reminder, then the desk", async () => {
  const c = await w.chat();
  const later = (min: number) => { clock.now = () => MONDAY + min * 60_000; };
  later(10); await chaseSilent();
  later(31); await chaseSilent(); await chaseSilent();
  later(45); await chaseSilent();
  assert.equal((await all("select 1 from messages where conversation_id=$1", [c.id])).length, 2);
  later(62); await chaseSilent(); later(200); await chaseSilent();
  clock.now = () => MONDAY;
  assert.equal((await all("select 1 from messages where conversation_id=$1", [c.id])).length, 2);
  const r = await conv(c.id);
  assert.deepEqual([r.status, r.outcome], ["needs_ops", "no_reply"]);
});

test("a cash-only brand never switches to prepaid", async () => {
  const c = await w.chat({ brand: "Lenskart Lite", reason_code: "COD_NOT_READY" });
  assert.match((await handleMessage(c.id, "can I pay by UPI?"))[0]!, /can't switch this order.*Which day/);
  await handleMessage(c.id, "yes");
  assert.equal(w.writes(c.awb).length, 0);
});

test("a brand's own reminder time is used", async () => {
  const c = await w.chat({ brand: "Wakefit" });
  const sent = async () => (await conv(c.id)).reminder_sent_at !== null;
  clock.now = () => MONDAY + 45 * 60_000; await chaseSilent();
  assert.equal(await sent(), false);
  clock.now = () => MONDAY + 61 * 60_000; await chaseSilent();
  assert.equal(await sent(), true);
  clock.now = () => MONDAY;
});

test("a mistake in brands.json is refused", () => {
  assert.throws(() => parseBrands({ Plum: { prepiad: false } }), /unknown setting/);
  assert.throws(() => parseBrands({ Plum: { prepaid: "no" } }), /must be a boolean/);
});

test("the agent is silent while the desk has the chat", async () => {
  const c = await w.chat();
  await one("update conversations set controlled_by='ops', status='with_ops' where id=$1", [c.id]);
  assert.deepEqual(await handleMessage(c.id, "tomorrow morning"), []);
  assert.equal((await handleMessage(c.id, "STOP")).length, 1);
});

test("'yes' and at once 'no wait, Tuesday': the yes is not booked", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  await Promise.all([handleMessage(c.id, "yes"), handleMessage(c.id, "no wait, wednesday evening instead")]);
  assert.equal(w.writes(c.awb).length, 0);
  await handleMessage(c.id, "yes");
  assert.deepEqual(w.writes(c.awb).map((x) => x.body.slot), ["evening"]);
});

test("'yes' and at once 'thanks' still books", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  await Promise.all([handleMessage(c.id, "yes"), handleMessage(c.id, "thanks")]);
  assert.equal(w.writes(c.awb, "reattempt").length, 1);
});

test("a return still waiting for the TMS is dropped when the customer wants the parcel after all", async () => {
  const c = await w.chat({ reason_code: "CUSTOMER_REFUSED" });
  await handleMessage(c.id, "I never ordered this");
  const row = await conv(c.id);
  await one("insert into writes (conversation_id, tenant_id, awb, ndr_id, kind, payload, idem_key, requested_by, next_try_at) values ($1,$2,$3,$4,'rto',$5,$6,'agent', now() + interval '1 hour')",
    [c.id, row.tenant_id, c.awb, row.ndr_id, JSON.stringify({ kind: "rto", reason: "x" }), `${c.awb}:late`]);
  await handleMessage(c.id, "actually I want it, please deliver");
  assert.equal((await one("select status from writes where idem_key=$1", [`${c.awb}:late`]))!.status, "cancelled");
});

test("the browser re-sends a yes that is still being handled: booked once, not cancelled", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow evening");
  await Promise.all([handleMessage(c.id, "yes, evening is fine", "same-id-1"), handleMessage(c.id, "yes, evening is fine", "same-id-1")]);
  assert.equal(w.writes(c.awb, "reattempt").length, 1);
});

test("a change of mind between two tries stops the write", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow evening");
  let tries = 0;
  const row = (await conv(c.id));
  w.tms.faults = [null, "error"];
  const r = await requestWrite(row, { kind: "reattempt", date: "2026-12-22", slot: "evening" }, "agent", await tmsFor(row.tenant_id), { stop: () => ++tries > 0 });
  w.tms.faults = [];
  assert.equal(r.status, "cancelled");
  assert.equal(w.writes(c.awb).length, 0);
});
