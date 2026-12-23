import { clock } from "../src/clock.ts";
import { config } from "../src/config.ts";
import { initDb } from "../src/db.ts";
import { addNdr, openConversation } from "../src/orchestrator.ts";
import { registerTenant, setClient } from "../src/tenants.ts";
import { TmsClient } from "../src/tms/client.ts";
import { RateLimiter } from "../src/tms/limiter.ts";
import { FakeTms } from "./fake-tms.ts";

export const MONDAY = Date.parse("2026-12-21T03:30:00Z"); // 9 am IST
let n = 0;

export async function world() {
  clock.now = () => MONDAY;
  config.llm.apiKey = "";
  await initDb({ memory: true });
  const tms = await new FakeTms().start();
  const tenant = await registerTenant("k");
  setClient(tenant, new TmsClient(tms.url, "k", new RateLimiter(1e6, 0), 1));
  /** A new NDR with an open chat. */
  const chat = async (over: Record<string, unknown> = {}) => {
    const ndr = tms.add({ awb: `AWB${1000 + n++}`, reason_code: "CUSTOMER_NOT_REACHABLE", ...over } as any);
    const { conv } = await addNdr(tenant, ndr, "eval");
    await openConversation(conv.id);
    return { id: conv.id as string, awb: ndr.awb, token: conv.token as string, ndr };
  };
  const writes = (awb: string, action?: string) => tms.writes.filter((w) => w.awb === awb && (!action || w.action === action));
  return { tms, tenant, chat, writes };
}
