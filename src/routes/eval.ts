import type { FastifyInstance } from "fastify";
import { one } from "../db.ts";
import { addNdr, handleMessage, inOrder, openConversation, send } from "../orchestrator.ts";
import { registerTenant, tmsFor } from "../tenants.ts";
import { TmsError } from "../tms/client.ts";
import { bad } from "./errors.ts";

const wrap = (texts: string[]) => texts.map((text) => ({ text }));

/** The contest's test hooks. They run the same code as the web chat; only the way in is different. */
export function evalRoutes(app: FastifyInstance) {
  app.post<{ Body: { awb?: unknown; tms_api_key?: unknown } }>("/api/eval/conversations", async (req) => {
    const { awb, tms_api_key: key } = req.body ?? {};
    if (typeof awb !== "string" || !awb || typeof key !== "string" || !key) throw bad(400, "BAD_REQUEST", "awb and tms_api_key are required");
    const tenant = await registerTenant(key);
    let ndr;
    try {
      ndr = await (await tmsFor(tenant)).ndrByAwb(awb);
    } catch (e) {
      if (e instanceof TmsError && (e.status === 401 || e.status === 403)) throw bad(401, "BAD_TMS_KEY", "The TMS rejected this key");
      if (e instanceof TmsError) throw bad(502, "TMS_UNAVAILABLE", "The TMS is not answering, please retry");
      throw e;
    }
    if (!ndr) throw bad(404, "NOT_FOUND", "No NDR for this AWB");
    const { conv } = await addNdr(tenant, ndr, "eval");
    const messages = await inOrder(conv.id, async () => {
      const c = (await one("select * from conversations where id=$1", [conv.id]))!;
      if (c.controlled_by === "ops") return []; // the desk has this chat, don't take it back
      // Asked again for the same AWB: start over, unless the outcome is already in the TMS.
      if (["rescued", "rto", "opted_out"].includes(c.status)) {
        const last = await one("select text from messages where conversation_id=$1 and sender='agent' order by id desc limit 1", [c.id]);
        const again = last && c.status !== "opted_out" ? await send(c, "agent", last.text) : null;
        return again ? [again] : [];
      }
      return openConversation(c.id);
    });
    return { conversation_id: conv.id, messages: wrap(messages) };
  });

  app.post<{ Params: { id: string }; Body: { text?: unknown } }>("/api/eval/conversations/:id/messages", async (req) => {
    const text = req.body?.text;
    if (typeof text !== "string" || !text.trim()) throw bad(400, "BAD_REQUEST", "text is required");
    if (!(await one("select 1 from conversations where id=$1", [req.params.id]))) throw bad(404, "NOT_FOUND", "No such conversation");
    return { messages: wrap(await handleMessage(req.params.id, text.replaceAll("\0", "").slice(0, 1000))) };
  });
}
