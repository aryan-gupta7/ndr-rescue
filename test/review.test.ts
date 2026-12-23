// Cases an independent review found by typing them in. Each one was a real bug.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { clock } from "../src/clock.ts";
import { config } from "../src/config.ts";
import { closeDb, one } from "../src/db.ts";
import { chaseSilent, giveBack, handleMessage, retryWrites, send } from "../src/orchestrator.ts";
import { TmsClient, TmsError } from "../src/tms/client.ts";
import { RateLimiter } from "../src/tms/limiter.ts";
import { tmsFor } from "../src/tenants.ts";
import { MONDAY, world } from "./setup.ts";

let w: Awaited<ReturnType<typeof world>>;
before(async () => { w = await world(); });
after(async () => { w.tms.stop(); await closeDb(); });
const conv = (id: string) => one("select * from conversations where id=$1", [id]) as Promise<any>;
const talk = async (id: string, ...turns: string[]) => { let r: string[] = []; for (const t of turns) r = await handleMessage(id, t); return r; };

for (const t of ["yes my brother ordered it", "haan bhai ne kiya tha", "yes but my wife wants it"])
  test(`"${t}" does not return the parcel`, async () => {
    const c = await w.chat({ reason_code: "CUSTOMER_REFUSED" });
    await talk(c.id, "I never ordered this", t);
    assert.equal(w.writes(c.awb).length, 0);
  });

for (const t of ["is this the right company?", "I can't say yes", "ok but I am travelling", "kal ya parso", "haan lekin gate band rahega", "ok who are you"])
  test(`"${t}" does not book`, async () => {
    const c = await w.chat();
    await talk(c.id, "tomorrow morning", t);
    assert.equal(w.writes(c.awb).length, 0);
  });

for (const t of ["yes", "Yes, correct", "haan ji", "ok book it", "हाँ जी, भेज दीजिए", "ஆமா சரி", "👍", "yes please send it tomorrow morning", "haan bhai theek hai kar do", "yep that works for me"])
  test(`"${t}" books`, async () => {
    const c = await w.chat();
    await talk(c.id, "tomorrow morning", t);
    assert.equal(w.writes(c.awb).length, 1);
  });

for (const t of ["don't cancel it", "cancel mat karo", "वापस मत भेजो"])
  test(`"${t}" is not a cancellation`, async () => {
    const c = await w.chat({ reason_code: "CUSTOMER_REFUSED" });
    await talk(c.id, t, "yes");
    assert.equal(w.writes(c.awb, "rto").length, 0);
  });

for (const t of ["Don't send it today, send tomorrow evening", "do not send it back, I want it", "please don't contact my neighbour"])
  test(`"${t}" is not an opt-out`, async () => {
    const c = await w.chat();
    await talk(c.id, t);
    assert.notEqual((await conv(c.id)).status, "opted_out");
  });

test("an old read-back does not survive a desk takeover", async () => {
  const c = await w.chat();
  await talk(c.id, "tomorrow morning");
  await one(`update conversations set controlled_by='ops', status='with_ops' where id=$1`, [c.id]);
  await send(await conv(c.id), "ops", "Morning is full. Is evening ok?");
  await giveBack(c.id);
  await talk(c.id, "ok");
  assert.equal(w.writes(c.awb).length, 0);
});

test("a slot that passed since the read-back is not booked", async () => {
  const c = await w.chat();
  await talk(c.id, "today morning");
  clock.now = () => MONDAY + 8 * 3600_000; // 5 pm
  const [reply] = await talk(c.id, "yes");
  clock.now = () => MONDAY;
  assert.equal(w.writes(c.awb).length, 0);
  assert.match(reply!, /too late for that slot/);
});

test("STOP while a booking is still being sent: the booking is dropped and the chat stays opted out", async () => {
  const c = await w.chat();
  const tms = await tmsFor(w.tenant), real = tms.shipment;
  await talk(c.id, "tomorrow morning");
  tms.shipment = async () => { throw new TmsError("INTERNAL", "down", 500, true); };
  await talk(c.id, "yes", "STOP");
  tms.shipment = real;
  await one("update writes set next_try_at=now() where conversation_id=$1", [c.id]);
  await retryWrites();
  assert.deepEqual(w.writes(c.awb).map((x) => x.action), ["opt-out"]);
  assert.equal((await conv(c.id)).status, "opted_out");
});

test("no reminder for a parcel that was booked or delivered elsewhere", async () => {
  const c = await w.chat();
  w.tms.shipments.get(c.awb)!.status = "DELIVERED";
  clock.now = () => MONDAY + 31 * 60_000;
  await chaseSilent();
  clock.now = () => MONDAY;
  assert.equal((await conv(c.id)).status, "closed");
  assert.equal((await conv(c.id)).reminder_sent_at, null);
});

test("the client gives up at the deadline, even while waiting for the limiter", async () => {
  const c = new TmsClient(w.tms.url, "k", new RateLimiter(0, 0), 1);
  const t = Date.now();
  await assert.rejects(c.shipment("X", "chat", Date.now() + 400), { temporary: true });
  assert.ok(Date.now() - t < 1500);
});

test("what the LLM is sent, and what it may decide", async () => {
  const seen: string[] = [];
  let answer: Record<string, unknown> = {};
  const llm = createServer(async (req, res) => {
    let raw = "";
    for await (const x of req) raw += x;
    seen.push(JSON.parse(raw).messages[1].content);
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }));
  });
  await new Promise<void>((r) => llm.listen(0, r));
  Object.assign(config.llm, { baseUrl: `http://127.0.0.1:${(llm.address() as AddressInfo).port}`, apiKey: "x", model: "m" });
  try {
    // While an address is being collected nothing is sent, keyword or not
    const a = await w.chat({ reason_code: "ADDRESS_ISSUE" });
    await talk(a.id, "B-12 Shanti Kunj, Andheri West", "you will find it easily I am sure");
    assert.deepEqual(seen, []);
    // Our own read-back holds the address, so only a label goes out
    const b = await w.chat({ reason_code: "ADDRESS_ISSUE" });
    await talk(b.id, "Flat 302, Shanti Apartments, near SBI ATM, 400021", "yes that is exactly where I live");
    assert.equal(seen.length, 1);
    assert.match(seen[0]!, /confirm_address/);
    assert.doesNotMatch(seen[0]!, /Shanti|SBI|400|302/);
    // The model says yes, the customer said maybe
    const c = await w.chat();
    await talk(c.id, "tomorrow morning");
    answer = { yes: true };
    await talk(c.id, "ok let me check with my wife first");
    assert.equal(w.writes(c.awb).length, 0);
    // The desk has the chat, so there is nothing to read
    const n = seen.length;
    await one("update conversations set controlled_by='ops', status='with_ops' where id=$1", [c.id]);
    await talk(c.id, "I would really like someone to help me here");
    assert.equal(seen.length, n);
  } finally {
    Object.assign(config.llm, { baseUrl: "", apiKey: "", model: "" });
    llm.close();
  }
});
