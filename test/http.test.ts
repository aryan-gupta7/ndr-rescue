import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { config } from "../src/config.ts";

Object.assign(config, { evalHooks: true, demoMode: false, consolePassword: "pw", webhookSecret: "hook-secret" });
const { buildApp } = await import("../src/server.ts"); // after the config is set
const { closeDb } = await import("../src/db.ts");
const { chaseDue, chaseSilent, handleMessage, retryWrites, send } = await import("../src/orchestrator.ts");
const { dbStats, one } = await import("../src/db.ts");
const { clock } = await import("../src/clock.ts");
const { poll, setLiveTenant } = await import("../src/ingest.ts");
const { requestWrite } = await import("../src/writeback.ts");
const { setClient, tenantId, tmsFor } = await import("../src/tenants.ts");
const { TmsClient } = await import("../src/tms/client.ts");
const { RateLimiter } = await import("../src/tms/limiter.ts");
const { world } = await import("./setup.ts");

let w: Awaited<ReturnType<typeof world>>, app: Awaited<ReturnType<typeof buildApp>>, cookie = "";
before(async () => {
  w = await world();
  app = await buildApp();
  const r = await app.inject({ method: "POST", url: "/api/login", payload: { password: "pw" } });
  cookie = String(r.headers["set-cookie"]).split(";")[0]!;
});
after(async () => { await app.close(); w.tms.stop(); await closeDb(); });

const desk = async (method: "GET" | "POST", path: string, payload?: object) => {
  const r = await app.inject({ method, url: `/api/console/${path}`, headers: { cookie }, payload });
  return { status: r.statusCode, body: r.json(), raw: r.body };
};
const post = async (url: string, payload: object) => { const r = await app.inject({ method: "POST", url, payload }); return { status: r.statusCode, body: r.json() }; };

test("eval hooks: the exact contract, and the write is done when the reply comes back", async () => {
  const ndr = w.tms.add({ awb: "HTTP1", reason_code: "CUSTOMER_NOT_REACHABLE" });
  const a = await post("/api/eval/conversations", { awb: ndr.awb, tms_api_key: "k" });
  assert.deepEqual(Object.keys(a.body).sort(), ["conversation_id", "messages"]);
  assert.deepEqual(Object.keys(a.body.messages[0]), ["text"]);
  const url = `/api/eval/conversations/${a.body.conversation_id}/messages`;
  await post(url, { text: "tomorrow evening" });
  const b = await post(url, { text: "yes" });
  assert.match(b.body.messages[0].text, /booked/);
  assert.equal(w.writes("HTTP1").length, 1);
});

test("eval hooks: bad input gets a clear 4xx", async () => {
  assert.equal((await post("/api/eval/conversations", {})).status, 400);
  assert.equal((await post("/api/eval/conversations", { awb: "NOPE", tms_api_key: "k" })).status, 404);
  assert.equal((await post("/api/eval/conversations/none/messages", { text: "hi" })).status, 404);
});

test("eval hooks: asking again after STOP sends nothing", async () => {
  w.tms.add({ awb: "HTTP2", reason_code: "CUSTOMER_NOT_REACHABLE" });
  const a = await post("/api/eval/conversations", { awb: "HTTP2", tms_api_key: "k" });
  await post(`/api/eval/conversations/${a.body.conversation_id}/messages`, { text: "STOP" });
  assert.deepEqual((await post("/api/eval/conversations", { awb: "HTTP2", tms_api_key: "k" })).body.messages, []);
});

test("every console endpoint needs a login", async () => {
  const c = await w.chat();
  for (const [m, p] of [["GET", "conversations"], ["GET", "metrics"], ["GET", `conversations/${c.id}`], ["POST", `conversations/${c.id}/takeover`], ["POST", `conversations/${c.id}/messages`], ["POST", `conversations/${c.id}/action`]] as const)
    assert.equal((await app.inject({ method: m, url: `/api/console/${p}` })).statusCode, 401, p);
  assert.equal((await app.inject({ url: "/api/console/metrics", headers: { cookie: `ndr_session=${Date.now() + 1e9}.fake` } })).statusCode, 401);
});

test("the console shows no phone, address or customer link before a takeover", async () => {
  const c = await w.chat({ reason_code: "ADDRESS_ISSUE", customer: { name: "Asha Verma", phone: "9812345678", preferred_language: "en" } });
  await handleMessage(c.id, "Flat 302, Shanti Apartments, near SBI ATM, 400021, call 9812345678");
  const before = (await desk("GET", `conversations/${c.id}`)).raw;
  assert.doesNotMatch(before, /9812345678|Shanti Apartments|SBI ATM|400021|\/c\//);
  assert.doesNotMatch((await desk("GET", `conversations?q=${c.awb}`)).raw, /9812345678|Shanti Apartments|400021/);
  assert.match((await desk("POST", `conversations/${c.id}/takeover`)).raw, /Shanti Apartments/);
});

test("desk: must take over to write, and a second booking needs a confirmation", async () => {
  const c = await w.chat();
  assert.equal((await desk("POST", `conversations/${c.id}/messages`, { text: "hi" })).body.error.code, "NOT_TAKEN_OVER");
  await handleMessage(c.id, "tomorrow morning");
  await handleMessage(c.id, "yes");
  await desk("POST", `conversations/${c.id}/takeover`);
  const change = { kind: "reattempt", date: "2026-12-23", slot: "evening" };
  assert.equal((await desk("POST", `conversations/${c.id}/action`, change)).body.error.code, "ALREADY_SCHEDULED");
  const ok = await desk("POST", `conversations/${c.id}/action`, { ...change, override: true });
  assert.deepEqual(ok.body.scheduled, { date: "2026-12-23", slot: "evening" });
  assert.equal((await desk("GET", "metrics")).body.double_bookings, 1); // the metric does count it
});

test("desk: no message after STOP, no Sunday bookings", async () => {
  const c = await w.chat();
  assert.equal((await desk("POST", `conversations/${c.id}/action`, { kind: "reattempt", date: "2026-12-27", slot: "morning" })).status, 400);
  await desk("POST", `conversations/${c.id}/takeover`);
  await handleMessage(c.id, "STOP");
  assert.equal((await desk("POST", `conversations/${c.id}/messages`, { text: "hello" })).body.error.code, "OPTED_OUT");
});

test("wrong passwords are limited, also with a made-up forwarded address in front", async () => {
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await app.inject({ method: "POST", url: "/api/login", payload: { password: "x" }, headers: { "x-forwarded-for": `1.2.3.${i}, 9.9.9.9` } })).statusCode;
  assert.equal(last, 429);
});

test("on Render the visitor's own address is counted, not the proxy's", async () => {
  config.ipHeader = "cf-connecting-ip";
  const login = async (ip: string) => (await app.inject({ method: "POST", url: "/api/login", payload: { password: "x" }, headers: { "cf-connecting-ip": ip } })).statusCode;
  try {
    let last = 0;
    for (let i = 0; i < 12; i++) last = await login("7.7.7.7");
    assert.equal(last, 429);
    assert.equal(await login("8.8.8.8"), 401);
  } finally {
    config.ipHeader = "";
  }
});

test("the webhook address is safe whatever the secret holds", () => assert.match(config.webhookPath, /^[0-9a-f]{32}$/));

test("the list shows people who are waiting before chats nobody answered", async () => {
  const silent = await w.chat(), asked = await w.chat();
  await one("update conversations set status='needs_ops', attention_reason='No reply after one reminder', last_message_at='2020-01-01' where id=$1", [silent.id]);
  await one("update conversations set status='needs_ops', attention_reason='Customer asked for a person' where id=$1", [asked.id]);
  const ids = (await desk("GET", "conversations?status=needs_ops")).body.data.map((r: any) => r.id);
  assert.ok(ids.indexOf(asked.id) < ids.indexOf(silent.id));
});

test("the webhook needs its secret", async () => {
  assert.equal((await post("/webhooks/tms/wrong", { awb: "X" })).status, 404);
  assert.equal((await post(`/webhooks/tms/${config.webhookPath}`, { data: { awb: "HTTP1" } })).status, 202);
});

// ---- One test per safeguard, so that removing any single one fails ------------------------------

test("a takeover silences the agent, and the reply is flagged for the desk", async () => {
  const c = await w.chat();
  await desk("POST", `conversations/${c.id}/takeover`);
  const before = (await desk("GET", "metrics")).body.needs_attention;
  assert.deepEqual(await handleMessage(c.id, "tomorrow evening"), []);
  assert.equal((await desk("GET", "metrics")).body.needs_attention, before + 1);
  assert.equal((await desk("GET", "conversations")).body.data.filter((r: any) => r.needs_attention).some((r: any) => r.id === c.id), true);
});

test("a desk booking the TMS has not confirmed is shown as pending, not booked", async () => {
  const c = await w.chat();
  const row = (await one("select * from conversations where id=$1", [c.id]))!;
  const down = { shipment: async () => { const { TmsError } = await import("../src/tms/client.ts"); throw new TmsError("X", "down", 500, true); } } as any;
  setClient(row.tenant_id, down);
  const r = await desk("POST", `conversations/${c.id}/action`, { kind: "reattempt", date: "2026-12-23", slot: "evening" });
  assert.deepEqual([r.body.writes.at(-1).status, r.body.scheduled], ["pending", null]);
  setClient(row.tenant_id, new TmsClient(w.tms.url, "k", new RateLimiter(1e6, 0), 1));
  await one("update writes set next_try_at=now() - interval '1 second' where conversation_id=$1", [c.id]);
  await retryWrites();
  const d = (await desk("GET", `conversations/${c.id}`)).body;
  assert.deepEqual(d.scheduled, { date: "2026-12-23", slot: "evening" });
  assert.match(d.messages.at(-1).text, /booked/);
});

test("a desk switch to prepaid sends the customer the payment link", async () => {
  const c = await w.chat({ reason_code: "COD_NOT_READY" });
  const d = (await desk("POST", `conversations/${c.id}/action`, { kind: "prepaid" })).body;
  assert.match(d.messages.at(-1).text, /https:\/\/pay\./);
});

test("the database alone stops a second agent booking", async () => {
  const c = await w.chat();
  const row = (await one("select * from conversations where id=$1", [c.id]))!;
  const book = (date: string) => one(`insert into writes (conversation_id, tenant_id, awb, ndr_id, kind, payload, idem_key, requested_by) values ($1,$2,$3,$4,'reattempt','{}',$5,'agent')`, [c.id, row.tenant_id, c.awb, row.ndr_id, `t-${c.awb}-${date}`]);
  await book("a");
  await assert.rejects(book("b"), /one_live_agent_reattempt/);
});

test("the idempotency key names the shipment and the NDR", async () => {
  const c = await w.chat();
  const row = (await one("select * from conversations where id=$1", [c.id]))!;
  await requestWrite(row, { kind: "prepaid" }, "agent", await tmsFor(row.tenant_id));
  assert.equal(w.tms.requests.at(-1)!.key, `${c.awb}:${row.ndr_id}:prepaid:1`);
});

test("send() itself refuses a customer who opted out", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "STOP");
  assert.equal(await send((await one("select * from conversations where id=$1", [c.id]))!, "agent", "hello"), null);
});

test("the default limit stays under the TMS's 30 a minute", async () => {
  const limiter = new RateLimiter();
  let sent = 0;
  for (let i = 0; i < 40; i++) limiter.acquire("chat", Date.now() + 200).then((ok) => { if (ok) sent++; });
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(sent, 28);
});

test("metrics: a return is not a rescue", async () => {
  const c = await w.chat({ reason_code: "CUSTOMER_REFUSED", brand: "OnlyReturns" });
  await handleMessage(c.id, "I never ordered this");
  assert.equal(w.writes(c.awb).length, 0); // not before the yes
  await handleMessage(c.id, "yes");
  const b = (await desk("GET", "metrics")).body.by_brand.find((x: any) => x.brand === "OnlyReturns");
  assert.deepEqual([b.contacted, b.rescued], [1, 0]);
});

test("an address given and then corrected stays hidden", async () => {
  const c = await w.chat({ reason_code: "ADDRESS_ISSUE" });
  for (const t of ["House 77, Peacock Colony, near Lotus Temple, 400021", "no", "Flat 9, Rose Villa, near SBI ATM, 400021"]) await handleMessage(c.id, t);
  assert.doesNotMatch((await desk("GET", `conversations/${c.id}`)).raw, /Peacock|Lotus|Rose Villa/);
});

test("odd input gets a 4xx or a normal answer, never a 500", async () => {
  const c = await w.chat();
  for (const p of ["conversations?q=a&q=b", "conversations?q=%00", "conversations?page=1e300"]) assert.equal((await desk("GET", p)).status, 200, p);
  assert.equal((await post(`/api/eval/conversations/${c.id}/messages`, { text: "hi\0there" })).status, 200);
});

test("polling opens chats for fresh NDRs, skips bad records, and is free when nothing is new", async () => {
  const live = new (await import("./fake-tms.ts")).FakeTms();
  await live.start();
  config.tmsApiKey = "live";
  setClient(tenantId("live"), new TmsClient(live.url, "live", new RateLimiter(1e6, 0), 1));
  await setLiveTenant();
  live.add({ awb: "BAD1", reason_code: "CUSTOMER_NOT_REACHABLE", attempted_at: new Date(clock.now()).toISOString() }).customer = null as any;
  live.add({ awb: "GOOD1", reason_code: "CUSTOMER_NOT_REACHABLE", attempted_at: new Date(clock.now()).toISOString() });
  await poll();
  assert.equal((await one("select status from conversations where awb='GOOD1'"))!.status, "open");
  live.ndrs.delete("BAD1");
  const before = dbStats.queries;
  await poll();
  assert.equal(dbStats.queries, before);
  await chaseSilent();
  assert.equal(chaseDue(), false);
  live.stop();
});

test("customers with no language on file: Hindi or Tamil where the data says so, else English", async () => {
  for (const [city, lang] of [["Patna", "hi"], ["Chennai", "ta"], ["Pune", "en"]]) {
    const c = await w.chat({ customer: { name: "A B", phone: "9812300000", preferred_language: null }, address: { line1: "1", city, pincode: "800001" } });
    assert.equal((await one("select lang from conversations where id=$1", [c.id]))!.lang, lang);
  }
});

test("prepaid is not written before the yes", async () => {
  const c = await w.chat({ reason_code: "COD_NOT_READY" });
  await handleMessage(c.id, "I want to pay online");
  assert.equal(w.writes(c.awb).length, 0);
  await handleMessage(c.id, "yes");
  assert.equal(w.writes(c.awb, "payment-mode").length, 1);
});

test("a booking that is already in place is not sent again", async () => {
  const c = await w.chat();
  Object.assign(w.tms.shipments.get(c.awb)!, { status: "REATTEMPT_SCHEDULED", next_attempt: { date: "2026-12-22", slot: "evening" } });
  await handleMessage(c.id, "tomorrow evening");
  assert.match((await handleMessage(c.id, "yes"))[0]!, /booked/);
  assert.equal(w.writes(c.awb).length, 0);
});

test("the second-booking warning comes before anything is sent", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow morning");
  await handleMessage(c.id, "yes");
  const n = async () => (await desk("GET", `conversations/${c.id}`)).body.writes.length;
  const before = await n();
  assert.equal((await desk("POST", `conversations/${c.id}/action`, { kind: "reattempt", date: "2026-12-23", slot: "evening" })).status, 409);
  assert.equal(await n(), before);
});

test("a date in the agent's message is not masked as an address", async () => {
  const c = await w.chat();
  await handleMessage(c.id, "tomorrow evening");
  await handleMessage(c.id, "yes");
  assert.match((await desk("GET", `conversations?q=${c.awb}`)).body.data[0].last_message, /22 December/);
});
