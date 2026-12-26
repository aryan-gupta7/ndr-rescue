import { createHash } from "node:crypto";

const e = process.env;
const num = (v: string | undefined, d: number) => (v === undefined || v === "" ? d : Number(v));
const on = (v: string | undefined) => v === "1" || v === "true";

export const config = {
  port: num(e.PORT, 3000),
  trustProxyHops: num(e.TRUST_PROXY_HOPS, 1), // proxies in front of us; more would let a caller fake its IP
  /** On Render every request comes through Cloudflare, which names the visitor in this header. */
  ipHeader: e.IP_HEADER ?? (e.RENDER ? "cf-connecting-ip" : ""),
  publicUrl: (e.PUBLIC_URL || e.RENDER_EXTERNAL_URL || "").replace(/\/$/, ""),
  databaseUrl: e.DATABASE_URL ?? "", // empty = PGlite, Postgres running inside this process
  pgliteDir: e.PGLITE_DIR ?? ".pglite",

  tmsBaseUrl: (e.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net").replace(/\/$/, ""),
  tmsApiKey: e.TMS_API_KEY ?? "", // the live tenant; empty = no polling
  demoTmsApiKey: e.DEMO_TMS_API_KEY ?? "", // for visitors' test shipments; empty = use the live key
  webhookSecret: e.WEBHOOK_SECRET ?? "",
  // The secret as it stands in the webhook address: hex, because a random secret can hold a "/".
  webhookPath: createHash("sha256").update(`webhook:${e.WEBHOOK_SECRET ?? ""}`).digest("hex").slice(0, 32),
  pollEverySec: num(e.POLL_EVERY_SEC, 120),

  evalHooks: on(e.EVAL_HOOKS),
  demoMode: on(e.DEMO_MODE),
  consolePassword: e.CONSOLE_PASSWORD ?? "",

  // NDRs older than this are listed as backlog; the desk starts those chats by hand.
  autoOpenMaxAgeHours: num(e.AUTO_OPEN_MAX_AGE_HOURS, 24),
  reminderAfterMin: num(e.REMINDER_AFTER_MIN, 30),
  handoverAfterMin: num(e.HANDOVER_AFTER_MIN, 30), // counted from the reminder

  llm: {
    // Any OpenAI-compatible endpoint. The defaults are LongCat's. No key = rules only.
    baseUrl: (e.LLM_BASE_URL || "https://api.longcat.chat/openai/v1").replace(/\/$/, ""),
    apiKey: e.LLM_API_KEY || e.LONGCAT_API_KEY || "",
    model: e.LLM_MODEL || "LongCat-2.6-Flash-Preview",
    // Provider-specific fields. LongCat fixes the temperature, so top_k 1 is what keeps readings steady.
    extra: JSON.parse(e.LLM_EXTRA_JSON || '{"thinking":{"type":"disabled"},"top_k":1}') as Record<string, unknown>,
    maxTokens: num(e.LLM_MAX_TOKENS, 200),
    // The chat link is public, so a stranger could empty the account. Past this we use the rules alone until midnight IST.
    dailyTokens: num(e.LLM_DAILY_TOKENS, 300_000),
    callsPerChat: num(e.LLM_CALLS_PER_CHAT, 20),
    cacheFile: e.LLM_CACHE_FILE ?? "", // for the eval: keeps answers between runs, so a repeat costs nothing
    usageFile: e.LLM_USAGE_FILE ?? "", // for the eval: one line of token counts per call
    timeoutMs: num(e.LLM_TIMEOUT_MS, 8000),
    usdPerMTokIn: num(e.LLM_USD_PER_MTOK_IN, 0.3),
    usdPerMTokOut: num(e.LLM_USD_PER_MTOK_OUT, 1.2),
    inrPerUsd: num(e.INR_PER_USD, 90),
  },
};
