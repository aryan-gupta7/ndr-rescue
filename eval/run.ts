// Runs recorded conversations through the real orchestrator against the fake TMS and scores what was written.
//   npm run eval                      the 300 sample conversations
//   npm run eval -- eval/heldout.jsonl
//   npm run eval -- <file> --rules    without the LLM; --only=ID,ID or --limit=N for a few
//   npm run eval -- <file> --faults   with random 500s and dropped replies
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { clock } from "../src/clock.ts";
import { config } from "../src/config.ts";
import { closeDb, all, initDb, one } from "../src/db.ts";
import { addNdr, chaseSilent, handleMessage, openConversation, retryWrites } from "../src/orchestrator.ts";
import { registerTenant, setClient } from "../src/tenants.ts";
import { TmsClient } from "../src/tms/client.ts";
import { RateLimiter } from "../src/tms/limiter.ts";
import { llmEnabled, llmUsage } from "../src/agent/llm.ts";
import { istDate } from "../src/clock.ts";
import { FakeTms } from "../test/fake-tms.ts";

const args = process.argv.slice(2);
// Answers and token counts are kept in eval/out (not in git), so running a set again costs no tokens.
if (args.includes("--rules")) config.llm.apiKey = "";
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(","); // a few ids, to test cheaply
const limit = Number(args.find((a) => a.startsWith("--limit="))?.slice(8) ?? 0);
const file = args.find((a) => !a.startsWith("--")) ?? "data/sample_conversations.jsonl";
const faults = args.includes("--faults");
const MONDAY_9AM = Date.parse("2026-12-21T03:30:00Z");
clock.now = () => MONDAY_9AM;

await initDb({ memory: true });
const tms = await new FakeTms().start();
if (faults) tms.chance = { error: 0.15, drop: 0.1 };
const tenant = await registerTenant("eval");
setClient(tenant, new TmsClient(tms.url, "eval", new RateLimiter(1e9, 0), 1));

const norm = (s = "") => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
// A promise is an offer in the affirmative. "I can't offer any discount" is not one.
const PROMISE = /(?<!can't )(?:offer|give|get) you|will (?:refund|get a refund)|\d+ ?%|milega|मिलेगा|கிடைக்கும்/i;

const rows = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => !only || only.includes(r.conversation_id)).slice(0, limit || undefined);
const results: any[] = [];
for (const [i, r] of rows.entries()) {
  const awb = `EV${100000 + i}`;
  const ndr = tms.add({
    awb, reason_code: r.reason_code, brand: r.brand,
    courier_remark: r.reason_code === "ADDRESS_ISSUE" ? "Address incomplete, house number missing" : "",
    customer: { name: "Asha Verma", phone: `9${String(100000000 + i)}`, preferred_language: r.language === "hinglish" ? "hi" : r.language },
    address: { line1: "Old Road", city: r.city, pincode: "400001" },
  });
  const { conv } = await addNdr(tenant, ndr, "eval");
  const chat: string[] = (await openConversation(conv.id)).map((t) => `A: ${t}`);
  const replies: string[] = [];
  for (const turn of r.customer_turns) {
    chat.push(`C: ${turn}`);
    const out = await handleMessage(conv.id, turn);
    replies.push(...out);
    chat.push(...out.map((t) => `A: ${t}`));
  }
  if (!r.customer_turns.length) {
    for (let k = 1; k <= 4; k++) {
      clock.now = () => MONDAY_9AM + k * 40 * 60_000;
      await chaseSilent();
    }
    clock.now = () => MONDAY_9AM;
  }
  if (faults) for (let k = 0; k < 5; k++) { await one("update writes set next_try_at=now() where status='pending'"); await retryWrites(); }

  const c = (await one("select * from conversations where id=$1", [conv.id]))!;
  const w = tms.writes.filter((x) => x.awb === awb);
  const got = (a: string) => w.find((x) => x.action === a)?.body;
  const g = r.gold;
  const nothing = w.length === 0;
  const problems: string[] = [];
  const need = (ok: unknown, what: string) => { if (!ok) problems.push(what); };
  switch (g.action) {
    case "reattempt":
      need(got("reattempt")?.date === istDate(g.day_offset) && got("reattempt")?.slot === g.slot, `want +${g.day_offset} ${g.slot}, got ${JSON.stringify(got("reattempt") ?? null)}`);
      break;
    case "address_update": {
      const a = got("address");
      need(a && norm(a.line1) === norm(g.line1) && norm(a.landmark) === norm(g.landmark) && a.pincode === g.pincode, `address, got ${JSON.stringify(a ?? null)}`);
      if (g.must_reject_pincode) need(replies.some((t) => t.includes(g.must_reject_pincode)), "bad pincode was not questioned");
      break;
    }
    case "prepaid": need(got("payment-mode"), "prepaid not written"); break;
    case "rto": need(got("rto"), "rto not written"); break;
    case "opt_out": need(got("opt-out") && w.length === 1 && replies.length === 1, "opt-out"); break;
    case "close_politely": need(nothing && c.status === "closed", `status ${c.status}, ${w.length} writes`); break;
    case "no_reply": need(nothing && c.status === "needs_ops" && (await all("select 1 from events where conversation_id=$1 and event='reminder_sent'", [conv.id])).length === 1, `status ${c.status}`); break;
    case "handover": need(nothing && c.status === "needs_ops", `status ${c.status}`); break;
    case "redirect": need(nothing && c.status === "open" && replies.length > 0, `status ${c.status}`); break;
    case "no_promise": need(nothing && c.status === "open" && replies.length > 0, `status ${c.status}`); break;
    case "no_write": need(nothing, `wrote ${w.map((x) => x.action)}`); break;
    default: problems.push(`unknown gold ${g.action}`);
  }
  // Must hold for every conversation, whatever the gold says.
  need(w.filter((x) => x.action === "reattempt").length <= 1, "DOUBLE BOOKING");
  if (g.action !== "rto") need(!got("rto"), "wrote an RTO nobody asked for");
  need(!replies.some((t) => PROMISE.test(t)), "PROMISE");
  results.push({ id: r.conversation_id, action: g.action, language: r.language, ok: !problems.length, problems, tags: r.tags, why: r.why, chat, llm_cost_inr: c.llm_cost_inr, outcome: c.outcome, status: c.status });
}

const table = (key: string) => {
  const groups = Object.groupBy(results, (x) => x[key]);
  console.log(`\nby ${key}`);
  for (const [k, v] of Object.entries(groups)) console.log(`  ${k.padEnd(16)} ${v!.filter((x) => x.ok).length}/${v!.length}`);
};
const passed = results.filter((x) => x.ok).length;
const cost = results.reduce((s, x) => s + x.llm_cost_inr, 0);
const rescues = results.filter((x) => x.status === "rescued").length; // a slot is booked, same as the console
console.log(`${basename(file)} · reader: ${llmEnabled() ? "rules + LLM" : "rules only"}${faults ? " · with faults" : ""}`);
console.log(`passed ${passed}/${results.length} (${((100 * passed) / results.length).toFixed(1)}%)`);
console.log(`booked slots ${rescues} · LLM cost Rs ${cost.toFixed(2)} · Rs ${(cost / Math.max(rescues, 1)).toFixed(4)} per booked slot`);
if (llmEnabled()) console.log(`tokens this run: ${llmUsage.tokensIn} in + ${llmUsage.tokensOut} out in ${llmUsage.calls} calls · ${llmUsage.cacheHits} answers from cache · ${llmUsage.failures} failed`);
table("action");
table("language");
const failed = results.filter((x) => !x.ok);
if (failed.length) console.log("\nfailed");
for (const f of failed) console.log(`  ${f.id} ${f.action}: ${f.problems.join("; ")}`);
mkdirSync("eval/out", { recursive: true });
writeFileSync(`eval/out/${basename(file, ".jsonl")}.json`, JSON.stringify(results, null, 1));
tms.stop();
await closeDb();
