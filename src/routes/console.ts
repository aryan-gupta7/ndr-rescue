import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { cityFor } from "../agent/decide.ts";
import { maskAddress, maskChat, maskName, maskPhone, maskText } from "../agent/mask.ts";
import { readByRules } from "../agent/rules.ts";
import type { Action } from "../agent/types.ts";
import { brandFor } from "../brands.ts";
import { dateProblem, SLOTS, type Slot } from "../clock.ts";
import { config } from "../config.ts";
import { all, one, type Row } from "../db.ts";
import { logEvent } from "../events.ts";
import { ATTENTION, SILENT, metrics } from "../metrics.ts";
import { deskWrote, giveBack, hasOptedOut, deskTaking, inOrder, openConversation, send, shipmentFor } from "../orchestrator.ts";
import { tmsFor } from "../tenants.ts";
import { cancelPending, requestWrite } from "../writeback.ts";
import { bad, visitor, clientId } from "./errors.ts";

// Stateless login: a signed expiry time in an HttpOnly cookie. Changing the password logs everyone out.
const SECRET = createHmac("sha256", config.consolePassword || randomBytes(32)).update("ndr-console").digest();
const DAY = 86_400_000;
const sign = (exp: string) => createHmac("sha256", SECRET).update(exp).digest("base64url");
const same = (a: string, b: string) => {
  const x = createHmac("sha256", SECRET).update(a).digest(), y = createHmac("sha256", SECRET).update(b).digest();
  return timingSafeEqual(x, y);
};
function loggedIn(req: FastifyRequest) {
  const [exp = "", mac = ""] = (/(?:^|;\s*)ndr_session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "").split(".");
  return Number(exp) > Date.now() && same(mac, sign(exp));
}
const fails = new Map<string, { n: number; until: number }>();

// One definition for the flag, the sort order and the metric.
// Only what a row shows, or needs for hiding the address: the list is read every few seconds.
const LIST_COLUMNS = `c.id, c.awb, c.brand, c.reason_code, c.attempt_no, c.cod_amount, c.lang, c.status, c.outcome, c.customer_name, c.phone, c.attempted_at, c.opened_at,
  c.last_message_at, c.controlled_by, c.attention_reason, c.line1, c.landmark, jsonb_build_object('draft', c.state->'draft', 'pending', c.state->'pending') as state`;
const needsAttention = (c: Row) => c.status === "needs_ops" || !!c.attention_reason;
const row = (c: Row) => ({
  id: c.id, awb: c.awb, brand: c.brand, reason_code: c.reason_code, attempt_no: c.attempt_no, cod_amount: c.cod_amount, lang: c.lang, status: c.status, outcome: c.outcome,
  customer_name_masked: maskName(c.customer_name), phone_masked: maskPhone(c.phone), attempted_at: c.attempted_at, opened_at: c.opened_at, last_message_at: c.last_message_at,
  last_message: c.last_message ? hideFor(c, [], [{ sender: c.last_sender, text: c.last_message }])(c.last_message).slice(0, 140) : null, controlled_by: c.controlled_by, needs_attention: needsAttention(c), attention_reason: c.attention_reason,
});

/** Everything we know of this customer's address, to hide it in chat text. The desk sees it once it takes over, and that is logged. */
function hideFor(c: Row, writes: Row[] = [], messages: Row[] = []): (t: string) => string {
  if (c.controlled_by === "ops") return maskText;
  // Also addresses given earlier and then corrected.
  const said = messages.filter((m) => m.sender === "customer").flatMap((m) => [readByRules(m.text), readByRules(m.text, "line1")]);
  const s = c.state ?? {}, parts = [c, s.draft, s.pending, ...said, ...writes.map((w) => w.payload)].flatMap((x: any) => [x?.line1, x?.landmark]).filter(Boolean);
  return (t) => maskChat(t, parts);
}

const load = async (id: string): Promise<Row> => {
  const c = await one("select * from conversations where id=$1", [id]);
  if (!c) throw bad(404, "NOT_FOUND", "No such conversation");
  return c;
};

const maskPayload = (p: any) => (p.kind === "address" ? { kind: p.kind, address: maskAddress(p.line1, p.city, p.pincode) } : p);

async function detail(id: string) {
  const c = await load(id);
  const [messages, events, writes] = await Promise.all([
    all("select id, sender, text, at from messages where conversation_id=$1 order by id", [id]),
    all("select * from events where conversation_id=$1 order by id", [id]),
    all("select * from writes where conversation_id=$1 order by id", [id]),
  ]);
  const hide = hideFor(c, writes, messages);
  // What the TMS itself has on record, so changes made by others show up next to ours.
  const onRecord = (shipmentFor(c)?.timeline ?? []).map((t) => ({ at: t.at, source: "tms_record", event: t.event.toLowerCase(), detail: hide(t.detail ?? ""), ok: null }));
  const timeline = [...events.map((e) => ({ at: e.at, source: e.source, event: e.event, detail: e.detail, ok: e.ok })), ...onRecord].sort((x, y) => +new Date(x.at) - +new Date(y.at));
  return {
    ...row({ ...c, last_message: messages.at(-1)?.text, last_sender: messages.at(-1)?.sender }),
    address_masked: c.controlled_by === "ops" ? [c.line1, c.landmark, c.city, c.pincode].filter(Boolean).join(", ") : maskAddress(c.line1, c.city, c.pincode),
    phone: c.controlled_by === "ops" ? c.phone : null, item: c.item, courier_remark: c.courier_remark, city: c.city, chat_url: config.demoMode ? `/c/${c.token}` : null, // it opens the chat as the customer, so demo only
   
    messages: messages.map((m) => ({ id: Number(m.id), from: m.sender, text: hide(m.text), at: m.at })),
    timeline,
    writes: writes.map((w) => ({ id: Number(w.id), kind: w.kind, payload_masked: maskPayload(w.payload), status: w.status, attempts: w.attempts, last_error: w.last_error, created_at: w.created_at, done_at: w.done_at })),
    scheduled: c.scheduled_date ? { date: c.scheduled_date, slot: c.scheduled_slot } : null,
  };
}

function parseAction(b: any, c: Row): Action {
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  if (b?.kind === "reattempt") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? "") || !SLOTS.includes(b.slot as Slot)) throw bad(400, "BAD_REQUEST", "Pick a date and a slot");
    if (dateProblem(b.date, b.slot) === "slot_over") throw bad(400, "SLOT_OVER", "That slot is already over today");
    if (dateProblem(b.date, b.slot)) throw bad(400, "BAD_DATE", "Pick a slot from now to 3 days ahead, not a Sunday");
    return { kind: "reattempt", date: b.date, slot: b.slot };
  }
  if (b?.kind === "rto") return { kind: "rto", reason: text(b.reason, 200) || "Returned by the desk" };
  if (b?.kind === "prepaid") {
    if (!brandFor(c.brand).prepaid) throw bad(409, "CASH_ONLY", `${c.brand} orders are cash only`);
    return { kind: "prepaid" };
  }
  if (b?.kind === "address") {
    const a = { line1: text(b.line1, 200), landmark: text(b.landmark, 100), pincode: text(b.pincode, 6) };
    if (!a.line1 || !a.landmark || !/^[1-9]\d{5}$/.test(a.pincode)) throw bad(400, "BAD_REQUEST", "Street, landmark and a 6-digit pincode are needed");
    return { kind: "address", ...a, city: cityFor(a.pincode, c.city) };
  }
  throw bad(400, "BAD_REQUEST", "Unknown action");
}

export function consoleRoutes(app: FastifyInstance) {
  app.post<{ Body: { password?: unknown } }>("/api/login", async (req, reply) => {
    if (!config.consolePassword) throw bad(503, "NO_PASSWORD_SET", "Set CONSOLE_PASSWORD to use the console");
    const f = fails.get(visitor(req));
    if (f && f.n >= 10 && f.until > Date.now()) throw bad(429, "TOO_MANY_TRIES", "Too many tries. Wait a few minutes.");
    if (!same(String(req.body?.password ?? ""), config.consolePassword)) {
      fails.set(visitor(req), { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 5 * 60_000 });
      throw bad(401, "WRONG_PASSWORD", "That password is not right");
    }
    const exp = String(Date.now() + 7 * DAY);
    const secure = config.publicUrl.startsWith("https") ? "; Secure" : "";
    return reply.header("set-cookie", `ndr_session=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${7 * 86400}${secure}`).send({ ok: true });
  });
  app.post("/api/logout", async (_req, reply) => reply.header("set-cookie", "ndr_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0").send({ ok: true }));

  app.register(async (desk) => {
    desk.addHook("onRequest", async (req) => {
      if (!loggedIn(req)) throw bad(401, "LOGIN_REQUIRED", "Please log in");
    });
    const base = "/api/console/conversations";
    type Id = { Params: { id: string }; Body: any };

    desk.get("/api/console/metrics", metrics);

    desk.get<{ Querystring: Record<string, string> }>(base, async (req) => {
      const q = Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, String(v).replaceAll("\0", "").slice(0, 100)])), params: unknown[] = [], where: string[] = [];
      const add = (sql: string, v: unknown) => where.push(sql.replace("?", `$${params.push(v)}`));
      if (q.reason) add("reason_code = ?", q.reason);
      if (q.brand) add("brand = ?", q.brand);
      if (q.lang) add("lang = ?", q.lang);
      if (q.q) add("strpos(upper(awb), ?) > 0", q.q.trim().toUpperCase());
      const cond = () => (where.length ? `where ${where.join(" and ")}` : "");
      // Status counts respect the other filters, so the tabs show what clicking them would give.
      const counts = Object.fromEntries((await all(`select status, count(*) as n from conversations ${cond()} group by 1`, params)).map((r) => [r.status, Number(r.n)]));
      if (q.status) add("status = ?", q.status);
      const total = q.status ? (counts[q.status] ?? 0) : Object.values<number>(counts).reduce((a, b) => a + b, 0);
      const per_page = 50, page = Math.min(1e6, Math.max(1, Math.trunc(Number(q.page)) || 1));
      const data = await all(
        `select ${LIST_COLUMNS}, (select text from messages m where m.conversation_id=c.id order by m.id desc limit 1) as last_message,
           (select sender from messages m where m.conversation_id=c.id order by m.id desc limit 1) as last_sender
         from conversations c ${cond()} order by (${ATTENTION} and not ${SILENT}) desc, ${ATTENTION} desc, case when ${ATTENTION} then coalesce(last_message_at, attempted_at) end, coalesce(last_message_at, attempted_at) desc, id limit ${per_page} offset ${(page - 1) * per_page}`, params);
      return { data: data.map(row), page, per_page, total, counts };
    });

    desk.get<Id>(`${base}/:id`, (req) => detail(req.params.id));

    /** Runs one desk action in the conversation's queue, then returns the fresh detail. */
    const act = (path: string, job: (c: Row, body: any) => Promise<unknown>) =>
      desk.post<Id>(`${base}/:id/${path}`, async (req) => {
        const { id } = await load(req.params.id);
        if (path === "takeover") deskTaking.add(id);
        try {
          await inOrder(id, async () => job(await load(id), req.body ?? {}));
        } finally {
          if (path === "takeover") deskTaking.delete(id);
        }
        return detail(req.params.id);
      });

    act("open", async (c) => {
      if (c.status !== "backlog") throw bad(409, "ALREADY_OPEN", "This chat has already started");
      await openConversation(c.id);
    });
    act("takeover", async (c) => {
      if (c.status === "opted_out") throw bad(409, "OPTED_OUT", "The customer has opted out");
      // A finished delivery keeps its result; the desk can still talk to the customer.
      await one(`update conversations set controlled_by='ops', attention_reason=null, status=case when status in ('rescued','rto') then status else 'with_ops' end,
        state=case when state->>'booked'='true' then state else state || '{"pending":null,"asking":null,"draft":{}}'::jsonb end where id=$1`, [c.id]);
      await logEvent(c.id, "ops", "desk_took_over");
    });
    act("release", async (c) => {
      await giveBack(c.id);
    });
    act("messages", async (c, b) => {
      const text = typeof b.text === "string" ? b.text.trim().slice(0, 1000) : "";
      if (!text) throw bad(400, "BAD_REQUEST", "text is required");
      if (await hasOptedOut(c)) throw bad(409, "OPTED_OUT", "The customer has opted out. No more messages can be sent.");
      if (c.controlled_by !== "ops") throw bad(409, "NOT_TAKEN_OVER", "Take over the chat first");
      await send(c, "ops", text, false, clientId(b.client_id));
      await one("update conversations set attention_reason=null where id=$1", [c.id]);
    });
    act("action", async (c, b) => {
      const a = parseAction(b, c);
      if (a.kind === "reattempt" && c.scheduled_date === a.date && c.scheduled_slot === a.slot) throw bad(409, "SAME_SLOT", "This delivery is already booked for exactly that slot");
      if (a.kind === "reattempt" && c.scheduled_date && b.override !== true) throw bad(409, "ALREADY_SCHEDULED", `Already booked for ${c.scheduled_date} ${c.scheduled_slot}`);
      const waiting = await one("select payload from writes where conversation_id=$1 and status='pending' and kind<>'opt_out'", [c.id]);
      if (waiting && b.override !== true) throw bad(409, "ALREADY_SCHEDULED", "An earlier update is still being sent to the TMS. Continue to cancel it and send yours.");
      if (waiting) await cancelPending(c.id, "Replaced by the desk");
      await logEvent(c.id, "ops", "desk_action", `${a.kind}${b.override !== true ? "" : a.kind === "reattempt" ? ", second booking confirmed by the desk" : ", confirmed over an existing booking"}`);
      const r = await requestWrite(c, a, "ops", await tmsFor(c.tenant_id), { override: b.override === true });
      if (r.status === "failed") throw bad(409, r.code, r.message);
      if (r.status === "done") await deskWrote(c, a, r.shipment?.payment_link ?? "");
    });
    act("resolve", async (c, b) => {
      if (!["needs_ops", "with_ops", "open"].includes(c.status)) throw bad(409, "NOT_OPEN", "This chat is already finished");
      await one("update conversations set status='closed', attention_reason=null, controlled_by='agent', resolved_at=now() where id=$1", [c.id]);
      await logEvent(c.id, "ops", "closed_by_desk", maskText(String(b.note ?? "").slice(0, 300)));
    });
  });
}
