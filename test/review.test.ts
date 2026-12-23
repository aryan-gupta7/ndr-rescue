// Cases an independent review found by typing them in. Each one was a real bug.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { clock } from "../src/clock.ts";
import { config } from "../src/config.ts";
import { closeDb, one } from "../src/db.ts";
import { chaseSilent, deskWrote, giveBack, handleMessage, retryWrites, send } from "../src/orchestrator.ts";
import { TmsClient, TmsError } from "../src/tms/client.ts";
import { RateLimiter } from "../src/tms/limiter.ts";
import { maskForLlm } from "../src/agent/mask.ts";
import { readByRules } from "../src/agent/rules.ts";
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

// ---- Second review: agent and safety ------------------------------------------------------------

for (const t of ["please don't return it! i want it", "order cancel mat karna, mujhe chahiye", "ரத்து செய்ய வேண்டாம், எனக்கு வேணும்", "who said cancel? I never said return it, bring my order tomorrow morning", "Maine mana nahi kiya tha, mujhe chahiye, kal shaam bhejo"])
  test(`"${t}" then yes never returns the parcel`, async () => {
    const c = await w.chat({ reason_code: "CUSTOMER_REFUSED" });
    await talk(c.id, t, "yes");
    assert.equal(w.writes(c.awb, "rto").length, 0);
  });

for (const t of ["I don't want these messages", "mujhe ye msgs nahi chahiye", "enakku indha message vendam", "मुझे परेशान मत करो, दोबारा संपर्क मत करना", "take me off this list"])
  test(`"${t}" is an opt-out`, async () => {
    const c = await w.chat();
    await talk(c.id, t);
    assert.equal((await conv(c.id)).status, "opted_out");
    assert.deepEqual(await talk(c.id, "yes"), []);
  });

for (const t of ["is 5pm ok?", "ek min ruk, sahi se dekh leta hu", "I said yes to nothing yet", "yes but not after 6", "haan par pehle call karna"])
  test(`"${t}" is not consent`, async () => {
    const c = await w.chat();
    await talk(c.id, "tomorrow evening", t);
    assert.equal(w.writes(c.awb).length, 0);
  });

for (const t of ["haanji", "kyun nahi, bilkul"])
  test(`"${t}" is a yes`, async () => {
    const c = await w.chat();
    await talk(c.id, "tomorrow evening", t);
    assert.equal(w.writes(c.awb).length, 1);
  });

for (const [t, day, slot] of [
  ["tomorrow before noon", 1, "morning"], ["not tomorrow, the day after. evening", 2, "evening"], ["naalaiku vendam, saturday maalai", 5, "evening"],
  ["Three days from now, evening", 3, "evening"], ["நாளை சாயந்திரம்", 1, "evening"], ["tomorrow after 5", 1, "evening"], ["kal subah office hai, kal shaam kar do", 1, "evening"],
] as const)
  test(`"${t}" is read as day +${day}, ${slot}`, () => {
    const r = readByRules(t);
    assert.deepEqual([r.dayOffset, r.slot], [day, slot]);
  });

test("a plain question is answered and does not count as confusion", async () => {
  const c = await w.chat({ cod_amount: 749 });
  assert.match((await talk(c.id, "how much do I pay?"))[0]!, /749/);
  await talk(c.id, "हैलो", "कौन सा सामान है ये?", "कितने पैसे देने हैं?");
  assert.equal((await conv(c.id)).status, "open");
  await talk(c.id, "परसों सुबह", "हाँ");
  assert.equal(w.writes(c.awb, "reattempt").length, 1);
});

test("the agent takes back an unclear chat when the customer gives a slot", async () => {
  const c = await w.chat();
  await talk(c.id, "asdf", "qwer", "zxcv");
  assert.equal((await conv(c.id)).status, "needs_ops");
  assert.deepEqual(await talk(c.id, "hmm"), []);
  await talk(c.id, "tomorrow evening", "yes");
  assert.equal((await conv(c.id)).status, "rescued");
});

test("a chat the customer asked a person for stays with the desk", async () => {
  const c = await w.chat();
  assert.deepEqual(await talk(c.id, "I want to talk to a human", "tomorrow evening"), []);
  assert.equal((await conv(c.id)).status, "needs_ops");
});

test("already paid goes to the desk, not to another payment link", async () => {
  const c = await w.chat({ reason_code: "COD_NOT_READY" });
  await talk(c.id, "I already paid online!!");
  assert.equal((await conv(c.id)).status, "needs_ops");
});

test("ruling out the booked day goes to the desk", async () => {
  const c = await w.chat();
  await talk(c.id, "tomorrow morning", "yes", "I won't be home tomorrow");
  assert.equal((await conv(c.id)).status, "needs_ops");
});

test("talk is not saved as the street", () => {
  assert.equal(readByRules("कल शाम को गार्ड को बोल दूँगा", "line1").line1, null);
  assert.equal(readByRules("Idiots cant read an address!! Its Door 19, Third Floor, Lake Road", "line1").line1, "Door 19, Third Floor, Lake Road");
});

test("the LLM gets no payment id, spelled-out phone, code or other person's name", () => {
  const out = maskForLlm("call my husband Ramesh on nine eight seven six five four three two one zero or 98.76.54.32.10, pay ashaverma91@okaxis, pan ABCDE1234F, asha dot verma at gmail dot com, flat C-14", "Asha Verma");
  assert.doesNotMatch(out, /Ramesh|nine|\d{2}|okaxis|ABCDE|gmail|verma|C-14/i);
  assert.equal(maskForLlm("can you come at 5pm on Monday", "Asha Verma"), "can you come at 5pm on Monday");
});

for (const t of ["your full refund is approved", "is it fun sized?", "Shital here, further details please"])
  test(`"${t}" is not abuse`, () => assert.ok(!readByRules(t).abuse));
for (const t of ["f*** you and your shitty company", "fuck off", "हरामखोर कुत्ते कहीं के", "neenga ellam waste, thirudanga"])
  test(`"${t}" is abuse`, () => assert.ok(readByRules(t).abuse));

// ---- Third review: TMS and write-back -----------------------------------------------------------

test("a read that answers about another shipment is never taken as booked", async () => {
  const c = await w.chat();
  await talk(c.id, "tomorrow evening");
  const real = w.tms.shipments.get(c.awb)!;
  const other = w.tms.shipments.get((await w.chat()).awb)!;
  Object.assign(other, { status: "REATTEMPT_SCHEDULED", next_attempt: { date: "2026-12-22", slot: "evening" } });
  w.tms.shipments.set(c.awb, other); // the TMS mixes the two up, then recovers
  setTimeout(() => w.tms.shipments.set(c.awb, real), 30);
  await talk(c.id, "yes");
  assert.equal(w.writes(c.awb, "reattempt").length, 1);
});

test("a write whose reply names another shipment is checked by reading again", async () => {
  const c = await w.chat();
  await talk(c.id, "tomorrow evening");
  w.tms.faults = [null, "wrong"];
  assert.match((await talk(c.id, "yes"))[0]!, /booked/);
  assert.equal(w.writes(c.awb).length, 1);
});

test("a booking made elsewhere while we retry is not doubled", async () => {
  const c = await w.chat();
  await talk(c.id, "tomorrow evening");
  w.tms.faults = [null, "error"];
  const s = w.tms.shipments.get(c.awb)!;
  const orig = w.tms.faults.shift.bind(w.tms.faults);
  w.tms.faults.shift = () => { const f = orig(); if (f === "error") Object.assign(s, { status: "REATTEMPT_SCHEDULED", next_attempt: { date: "2026-12-23", slot: "morning" } }); return f; };
  await talk(c.id, "yes");
  assert.equal(w.writes(c.awb).length, 0);
  assert.equal((await conv(c.id)).status, "needs_ops");
});

test("an opt-out the TMS refuses on retry is shown to the desk", async () => {
  const c = await w.chat();
  await talk(c.id, "STOP");
  w.tms.shipments.delete(c.awb); // now answers 404
  await one("update writes set status='pending', next_try_at=now() - interval '1 second' where conversation_id=$1", [c.id]);
  await retryWrites();
  const r = await conv(c.id);
  assert.match(r.attention_reason, /Opt-out not saved/);
  assert.equal(r.status, "opted_out");
});

test("a return made in the TMS is noticed before we say it is booked", async () => {
  const c = await w.chat();
  await talk(c.id, "tomorrow evening", "yes");
  w.tms.shipments.get(c.awb)!.status = "RTO_CONFIRMED";
  const [reply] = await talk(c.id, "when will it come?");
  assert.doesNotMatch(reply!, /booked/);
  assert.equal((await conv(c.id)).outcome, "rto");
});

test("the customer is told when the desk books, and a late yes does not book again", async () => {
  const c = await w.chat();
  await talk(c.id, "tomorrow evening");
  await deskWrote(await conv(c.id), { kind: "reattempt", date: "2026-12-23", slot: "morning" });
  const last = (await one("select text from messages where conversation_id=$1 order by id desc limit 1", [c.id])) as any;
  assert.match(last.text, /23 December.*morning/);
  await talk(c.id, "yes");
  assert.equal(w.writes(c.awb).length, 0);
});
