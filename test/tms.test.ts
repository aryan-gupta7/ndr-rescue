import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { TmsClient } from "../src/tms/client.ts";
import { RateLimiter } from "../src/tms/limiter.ts";
import { FakeTms } from "./fake-tms.ts";

const tms = new FakeTms();
let client: TmsClient;
before(async () => { await tms.start(); });
after(() => tms.stop());
beforeEach(() => { tms.requests = []; tms.writes = []; tms.faults = []; client = new TmsClient(tms.url, "k", new RateLimiter(1e6, 0), 1); });

test("retries 500s", async () => {
  tms.add({ awb: "A1", reason_code: "X" });
  tms.faults = ["error", "error"];
  assert.equal((await client.shipment("A1")).awb, "A1");
  assert.equal(tms.requests.length, 3);
});

test("a dropped reply is retried with the same key and takes effect once", async () => {
  tms.add({ awb: "A2", reason_code: "X" });
  tms.faults = ["drop"];
  const r = await client.write("A2", "payment-mode", { mode: "prepaid" }, "key-1");
  assert.equal(r.payment_mode, "PREPAID_PENDING");
  assert.deepEqual(tms.requests.map((x) => x.key), ["key-1", "key-1"]);
  assert.equal(tms.writes.length, 1);
});

test("a 429 waits for Retry-After", async () => {
  tms.add({ awb: "A3", reason_code: "X" });
  tms.faults = ["429"];
  const t = Date.now();
  await client.shipment("A3");
  assert.ok(Date.now() - t >= 950);
});

test("4xx errors are not retried", async () => {
  await assert.rejects(client.shipment("NOPE"), { code: "NOT_FOUND", temporary: false });
  assert.equal(tms.requests.length, 1);
});

test("reads every page", async () => {
  for (let i = 0; i < 120; i++) tms.add({ awb: `P${i}`, reason_code: "X" });
  let n = 0;
  for await (const page of client.listNdrs()) n += page.length;
  assert.equal(n, tms.ndrs.size);
});

test("limiter: never over the limit, and chat goes before background", async () => {
  const limiter = new RateLimiter(5, 2, 300);
  const order: string[] = [];
  const t0 = Date.now(), times: number[] = [];
  const go = (p: "chat" | "background") => limiter.acquire(p).then(() => { order.push(p); times.push(Date.now() - t0); });
  await Promise.all([...Array(6).fill("background"), ...Array(4).fill("chat")].map(go));
  // 3 background go at once (5 minus the 2 kept free), then chat takes the 2 kept free
  assert.deepEqual(order.slice(0, 5), ["background", "background", "background", "chat", "chat"]);
  for (const t of times) assert.ok(times.filter((x) => x >= t && x < t + 290).length <= 5);
});

test("a long pause does not hold a customer past their own deadline", async () => {
  const l = new RateLimiter(28, 10);
  l.pause(60_000);
  const t = Date.now();
  assert.equal(await l.acquire("chat", Date.now() + 300), false);
  assert.ok(Date.now() - t < 1000);
});

test("after a restart, polling sits out the first window and chat does not", async () => {
  const l = new RateLimiter(28, 10, 300, true);
  const t = Date.now();
  assert.equal(await l.acquire("chat"), true);
  assert.ok(Date.now() - t < 100);
  await l.acquire("background");
  assert.ok(Date.now() - t >= 290);
});

test("the eval hook and visitors do not wait behind polling, webhooks do", async () => {
  tms.add({ awb: "A9", reason_code: "X" });
  const c = new TmsClient(tms.url, "k", new RateLimiter(28, 10, 400, true), 1);
  const t = Date.now();
  await c.ndrByAwb("A9");
  assert.ok(Date.now() - t < 200);
  await c.ndrByAwb("A9", "background");
  assert.ok(Date.now() - t >= 390);
});
