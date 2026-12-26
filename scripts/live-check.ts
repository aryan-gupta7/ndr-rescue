// Runs every outcome through the eval hooks of a running service, then reads the TMS to check what was really written.
//   node scripts/live-check.ts http://localhost:3100
// Makes its own sandbox tenant, so it does not touch the live one.
const base = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const TMS = process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net";

async function call(url: string, init: RequestInit = {}): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...init, headers: { "content-type": "application/json", ...init.headers } });
    if (r.ok) return r.json();
    if ((r.status !== 429 && r.status < 500) || i > 8) throw new Error(`${r.status} ${url} ${await r.text()}`);
    await new Promise((ok) => setTimeout(ok, r.status === 429 ? 1000 * Number(r.headers.get("retry-after") ?? 5) : 500 * (i + 1)));
  }
}
const { api_key } = await call(`${TMS}/v1/sandbox/tenants`, { method: "POST", body: JSON.stringify({ name: "live-check" }) });
const auth = { authorization: `Bearer ${api_key}` };

// The courier does not come on Sundays, and "today evening" may be over: use the first weekday from tomorrow on.
const day = new Date(Date.now() + 5.5 * 3600e3 + 864e5);
if (day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
const name = (l: string) => day.toLocaleDateString(l, { weekday: "long", timeZone: "UTC" });
const cases: [string, string, string[], (s: any) => boolean][] = [
  ["CUSTOMER_NOT_REACHABLE", "en", [`${name("en-IN")} evening`, "yes"], (s) => s.next_attempt?.slot === "evening"],
  ["FUTURE_DELIVERY_REQUESTED", "hi", [`${name("hi-IN")} सुबह भेज दीजिए`, "हाँ"], (s) => s.next_attempt?.slot === "morning"],
  ["ADDRESS_ISSUE", "ta", ["முகவரி தவறு. Plot 9, Lane 4, Shivaji Colony, SBI ATM அருகில், பின்கோடு 64101", "641012", "ஆம்", `${name("ta-IN")} மாலை`, "ஆம்"], (s) => s.address.pincode === "641012" && !!s.next_attempt],
  ["COD_NOT_READY", "hi", ["Cash nahi tha, online pay karna hai", "haan"], (s) => s.payment_mode.startsWith("PREPAID")],
  ["CUSTOMER_REFUSED", "en", ["I never ordered this", "yes"], (s) => s.status.startsWith("RTO")],
  ["CUSTOMER_NOT_REACHABLE", "en", ["STOP"], (s) => s.opted_out === true],
  ["CUSTOMER_REFUSED", "hi", ["Discount do toh le lunga"], (s) => s.status === "NDR"],
  ["CUSTOMER_NOT_REACHABLE", "en", ["you useless idiots"], (s) => s.status === "NDR"],
];
let failed = 0;
for (const [reason_code, language, turns, ok] of cases) {
  const ndr = await call(`${TMS}/v1/sandbox/ndr`, { method: "POST", headers: auth, body: JSON.stringify({ reason_code, language, customer_name: "Test" }) });
  const t0 = Date.now();
  const c = await call(`${base}/api/eval/conversations`, { method: "POST", body: JSON.stringify({ awb: ndr.awb, tms_api_key: api_key }) });
  let silent = !c.messages.length;
  const lines = c.messages.map((m: any) => `  A: ${m.text}`);
  for (const text of turns) {
    const r = await call(`${base}/api/eval/conversations/${c.conversation_id}/messages`, { method: "POST", body: JSON.stringify({ text }) });
    silent ||= !r.messages.length;
    lines.push(`  C: ${text}`, ...r.messages.map((m: any) => `  A: ${m.text}`));
  }
  const s = await call(`${TMS}/v1/shipments/${ndr.awb}`, { headers: auth });
  const booked = s.timeline.filter((e: any) => e.event === "REATTEMPT_SCHEDULED").length;
  const good = ok(s) && booked <= 1 && !silent;
  if (!good) failed++;
  console.log(`${good ? "ok  " : "FAIL"} ${reason_code} ${ndr.awb} ${((Date.now() - t0) / 1000).toFixed(1)}s\n${lines.join("\n")}\n  TMS: ${s.timeline.map((e: any) => e.event).join(" > ")}`);
}
console.log(failed ? `${failed} failed` : "all passed");
process.exitCode = failed ? 1 : 0;
