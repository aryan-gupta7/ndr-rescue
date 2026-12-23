const e = process.env;
const num = (v: string | undefined, d: number) => (v === undefined || v === "" ? d : Number(v));
const on = (v: string | undefined) => v === "1" || v === "true";

export const config = {
  port: num(e.PORT, 3000),
  trustProxyHops: num(e.TRUST_PROXY_HOPS, 1), // proxies in front of us; more would let a caller fake its IP
  publicUrl: (e.PUBLIC_URL ?? "").replace(/\/$/, ""),
  databaseUrl: e.DATABASE_URL ?? "", // empty = PGlite, Postgres running inside this process
  pgliteDir: e.PGLITE_DIR ?? ".pglite",

  tmsBaseUrl: (e.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net").replace(/\/$/, ""),
  tmsApiKey: e.TMS_API_KEY ?? "", // the live tenant; empty = no polling
  demoTmsApiKey: e.DEMO_TMS_API_KEY ?? "", // for visitors' test shipments; empty = use the live key
  webhookSecret: e.WEBHOOK_SECRET ?? "",
  pollEverySec: num(e.POLL_EVERY_SEC, 120),

  evalHooks: on(e.EVAL_HOOKS),
  demoMode: on(e.DEMO_MODE),
  consolePassword: e.CONSOLE_PASSWORD ?? "",

  // NDRs older than this are listed as backlog; the desk starts those chats by hand.
  autoOpenMaxAgeHours: num(e.AUTO_OPEN_MAX_AGE_HOURS, 24),
  reminderAfterMin: num(e.REMINDER_AFTER_MIN, 30),
  handoverAfterMin: num(e.HANDOVER_AFTER_MIN, 30), // counted from the reminder

  llm: {
    baseUrl: (e.LLM_BASE_URL ?? "").replace(/\/$/, ""), // any OpenAI-compatible endpoint
    apiKey: e.LLM_API_KEY ?? "",
    model: e.LLM_MODEL ?? "",
    timeoutMs: num(e.LLM_TIMEOUT_MS, 8000),
    usdPerMTokIn: num(e.LLM_USD_PER_MTOK_IN, 0),
    usdPerMTokOut: num(e.LLM_USD_PER_MTOK_OUT, 0),
    inrPerUsd: num(e.INR_PER_USD, 90),
  },
};
