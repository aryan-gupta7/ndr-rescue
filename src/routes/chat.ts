import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { LANGS } from "../agent/types.ts";
import { maskAwb } from "../agent/mask.ts";
import { brandFor } from "../brands.ts";
import { config } from "../config.ts";
import { all, one, type Row } from "../db.ts";
import { demoTenant, ingestAwb, liveTenant } from "../ingest.ts";
import { addNdr, handleMessage, openConversation } from "../orchestrator.ts";
import { tmsFor } from "../tenants.ts";
import { bad, visitor, clientId } from "./errors.ts";

const REASONS = ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"];

const byToken = async (token: string): Promise<Row> => {
  const c = await one("select * from conversations where token=$1", [token]);
  if (!c) throw bad(404, "NOT_FOUND", "This chat link is not valid");
  return c;
};

/** The next message may hold an address, so the page must not send it to the browser's speech service. */
const mayBeAddress = (c: Row) => ["line1", "landmark", "pincode"].includes(c.state.asking) || c.state.pending?.kind === "address" || (c.reason_code === "ADDRESS_ISSUE" && !c.state.addressDone);

const view = async (c: Row) => ({
  type_only: mayBeAddress(c),
  brand: brandFor(c.brand).displayName, awb_masked: maskAwb(c.awb), item: c.item, lang: c.lang, status: c.status, opted_out: c.status === "opted_out",
  messages: (await all("select id, sender, text, at from messages where conversation_id=$1 order by id", [c.id])).map((m) => ({ id: Number(m.id), from: m.sender, text: m.text, at: m.at })),
});

export function chatRoutes(app: FastifyInstance) {
  app.get<{ Params: { token: string } }>("/api/chat/:token", async (req) => view(await byToken(req.params.token)));

  app.post<{ Params: { token: string }; Body: { text?: unknown; client_id?: unknown } }>("/api/chat/:token/messages", async (req) => {
    const c = await byToken(req.params.token);
    const text = req.body?.text;
    if (typeof text !== "string" || !text.trim()) throw bad(400, "BAD_REQUEST", "text is required");
    await handleMessage(c.id, text.replaceAll("\0", "").trim().slice(0, 1000), clientId(req.body.client_id));
    return view(await byToken(req.params.token));
  });

  app.get("/api/config", async () => ({ demo: config.demoMode && !!demoTenant, demo_password: config.demoMode ? config.consolePassword || null : null }));

  if (config.demoMode) {
    // Every test shipment costs TMS requests, so nobody gets to make many at once.
    const made: { ip: string; at: number }[] = [];
    const PER_IP = 5, IN_ALL = 12;
    app.post<{ Body: { reason_code?: string; language?: string; customer_name?: string } }>("/api/demo/ndr", async (req) => {
      const { reason_code = "", language = "en", customer_name = "" } = req.body ?? {};
      if (!demoTenant) throw bad(503, "NO_TMS_KEY", "The demo has no TMS key");
      if (!REASONS.includes(reason_code) || !(LANGS as string[]).includes(language)) throw bad(400, "BAD_REQUEST", "Unknown reason or language");
      while (made.length && made[0]!.at < Date.now() - 60_000) made.shift();
      if (made.length >= IN_ALL || made.filter((m) => m.ip === visitor(req)).length >= PER_IP) throw bad(429, "TOO_MANY", "Too many test deliveries just now. Please try again in a minute.");
      made.push({ ip: visitor(req), at: Date.now() });
      const ndr = await (await tmsFor(demoTenant)).createSandboxNdr(reason_code, language === "hinglish" ? "hi" : language, String(customer_name).slice(0, 40) || "Test customer");
      if (language === "hinglish") ndr.customer.preferred_language = "hinglish"; // the TMS only knows hi
      const { conv } = await addNdr(demoTenant, ndr, "demo");
      await openConversation(conv.id);
      return { conversation_id: conv.id, awb: conv.awb, chat_url: `/c/${conv.token}` };
    });
  }

  if (config.webhookSecret) {
    app.post<{ Params: { secret: string }; Body: unknown }>("/webhooks/tms/:secret", async (req, reply) => {
      const given = Buffer.from(req.params.secret), want = Buffer.from(config.webhookPath);
      if (given.length !== want.length || !timingSafeEqual(given, want)) throw bad(404, "NOT_FOUND", "Not found");
      const awb = JSON.stringify(req.body ?? {}).match(/"awb":"([A-Za-z0-9-]{4,40})"/)?.[1];
      if (awb && liveTenant) ingestAwb(awb).catch((e) => console.error("webhook ingest failed:", e.message)); // the next poll picks it up
      return reply.code(202).send({ ok: true });
    });
  }
}
