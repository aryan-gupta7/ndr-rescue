import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { config } from "./config.ts";
import { istDate } from "./clock.ts";
import { closeDb, initDb, one } from "./db.ts";
import { ingestState, liveTenant, poll, setDemoTenant, setLiveTenant } from "./ingest.ts";
import { chaseDue, chaseSilent, retryWrites } from "./orchestrator.ts";
import { retriesDue } from "./writeback.ts";
import { chatRoutes } from "./routes/chat.ts";
import { consoleRoutes } from "./routes/console.ts";
import { evalRoutes } from "./routes/eval.ts";
import { tmsFor } from "./tenants.ts";
import { TmsError } from "./tms/client.ts";
import { llmEnabled, llmState, restoreLlmUse } from "./agent/llm.ts";

export async function buildApp() {
  // No request logging: URLs hold chat tokens and bodies hold addresses.
  const app = Fastify({ logger: false, trustProxy: (_address, hop) => hop < config.trustProxyHops, bodyLimit: 64 * 1024 });

  app.setErrorHandler((e: any, _req, reply) => {
    const status = e.statusCode ?? (e instanceof TmsError ? 502 : 500);
    if (status >= 500) console.error(e);
    reply.code(status).send({ error: { code: e.code ?? "INTERNAL", message: status >= 500 && !e.statusCode ? "Something went wrong on our side" : e.message } });
  });
  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff").header("x-frame-options", "DENY").header("referrer-policy", "no-referrer");
    reply.header("content-security-policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
  });

  app.register(fastifyStatic, { root: fileURLToPath(new URL("../public", import.meta.url)), prefix: "/static/" });
  app.get("/", (_q, r) => r.sendFile("index.html"));
  app.get("/console", (_q, r) => r.sendFile("console.html"));
  app.get("/c/:token", (_q, r) => r.sendFile("chat.html"));
  // Does not ask the database, or the uptime ping would keep a free one awake all month. /healthz?db=1 does.
  app.get<{ Querystring: { db?: string } }>("/healthz", async (req) => {
    if (req.query.db) await one("select 1");
    return { ok: true, ai: llmState(), last_poll_at: ingestState.last_poll_at };
  });

  chatRoutes(app);
  consoleRoutes(app);
  if (config.evalHooks) evalRoutes(app);
  return app;
}

/** Runs a job again `sec` after it finishes, so runs never overlap. */
function every(sec: number, job: () => Promise<unknown>) {
  const run = async () => {
    try {
      await job();
    } catch (e) {
      console.error("background job failed:", (e as Error).message);
    }
    timer = setTimeout(run, sec * 1000);
  };
  let timer = setTimeout(run, 1000);
  return () => clearTimeout(timer);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await initDb();
  const used = await one("select tokens from llm_days where day=$1", [istDate()]);
  if (used) restoreLlmUse(istDate(), used.tokens);
  await setLiveTenant();
  await setDemoTenant();
  const app = await buildApp();
  await app.listen({ port: config.port, host: "0.0.0.0" });
  console.log(`listening on ${config.port}, reader: ${llmEnabled() ? "rules + LLM" : "rules only"}, live tenant: ${liveTenant ? "yes" : "no"}`);

  const stops = [every(15, async () => retriesDue() && retryWrites()), every(30, async () => chaseDue() && chaseSilent()), every(config.pollEverySec, poll)];
  if (liveTenant && config.publicUrl && config.webhookSecret) {
    (await tmsFor(liveTenant)).registerWebhook(`${config.publicUrl}/webhooks/tms/${config.webhookSecret}`).catch((e) => console.error("webhook not registered:", e.message));
  }
  for (const sig of ["SIGTERM", "SIGINT"] as const)
    process.once(sig, async () => {
      stops.forEach((s) => s());
      await app.close();
      await closeDb();
      process.exit(0);
    });
}
