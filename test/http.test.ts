import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { config } from "../src/config.ts";

Object.assign(config, { evalHooks: true, demoMode: false, consolePassword: "pw", webhookSecret: "hook-secret" });
const { buildApp } = await import("../src/server.ts"); // after the config is set
const { closeDb } = await import("../src/db.ts");
const { handleMessage } = await import("../src/orchestrator.ts");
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

test("the webhook needs its secret", async () => {
  assert.equal((await post("/webhooks/tms/wrong", { awb: "X" })).status, 404);
  assert.equal((await post("/webhooks/tms/hook-secret", { data: { awb: "HTTP1" } })).status, 202);
});
