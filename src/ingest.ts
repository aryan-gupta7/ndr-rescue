import { brandFor } from "./brands.ts";
import { clock } from "./clock.ts";
import { config } from "./config.ts";
import { all, one } from "./db.ts";
import { addNdr, inOrder, openConversation } from "./orchestrator.ts";
import { registerTenant, tmsFor } from "./tenants.ts";

export const ingestState = { last_poll_at: null as string | null, last_error: null as string | null, seen: 0 };
export let liveTenant = "";
export const setLiveTenant = async () => (liveTenant = config.tmsApiKey ? await registerTenant(config.tmsApiKey) : "");
/** Visitors' test shipments. Their own key keeps them from using up the live key's request limit. */
export let demoTenant = "";
export const setDemoTenant = async () => (demoTenant = config.demoTmsApiKey ? await registerTenant(config.demoTmsApiKey) : liveTenant);

let polling = false;
// NDRs already saved, kept in memory. A poll that finds nothing new then never touches the database, so a free one can sleep.
const known = new Set<string>();
let loaded = false, openDue = true;
/** Reads the whole NDR feed. The webhook drops events, so this is the source of truth; seeing an NDR twice does nothing. */
export async function poll() {
  if (polling || !liveTenant) return;
  polling = true;
  try {
    let seen = 0, skipped = 0;
    if (!loaded) for (const r of await all("select ndr_id from conversations where tenant_id=$1", [liveTenant])) known.add(r.ndr_id);
    loaded = true;
    for await (const page of (await tmsFor(liveTenant)).listNdrs("open")) {
      for (const n of page) {
        if (n && known.has(n.ndr_id)) continue;
        // One bad record must not hide the ones after it.
        await addNdr(liveTenant, n, "live").then(() => { known.add(n.ndr_id); openDue = true; }, (e) => { skipped++; console.error("NDR skipped:", n?.ndr_id, e.message); });
      }
      seen += page.length;
      ingestState.seen = Math.max(ingestState.seen, seen);
      if (openDue) await openFresh(); // don't make customers wait for the last page
    }
    ingestState.seen = seen;
    ingestState.last_poll_at = new Date().toISOString();
    ingestState.last_error = skipped ? `${skipped} NDR${skipped > 1 ? "s" : ""} skipped: bad data` : null;
  } catch (e) {
    ingestState.last_error = (e as Error).message;
    console.error("poll failed:", (e as Error).message);
  } finally {
    polling = false;
  }
}

/** Starts chats for recent failures. Older ones stay as backlog for the desk to start. */
async function openFresh() {
  const since = new Date(clock.now() - config.autoOpenMaxAgeHours * 3600_000);
  const fresh = await all("select id, brand from conversations where tenant_id=$1 and status='backlog' and attempted_at > $2 order by attempted_at desc limit 500", [liveTenant, since]);
  for (const c of fresh) if (brandFor(c.brand).autoOpen) await openIfBacklog(c.id);
  openDue = false; // stays true if one of these failed, so the next poll tries again
}

const openIfBacklog = (id: string) =>
  inOrder(id, async () => {
    const c = await one("select status from conversations where id=$1", [id]);
    if (c?.status === "backlog") await openConversation(id);
  });

/** The webhook only tells us where to look. We fetch the NDR ourselves instead of trusting the payload. */
const looking = new Map<string, boolean>(); // AWB -> asked again while we were looking it up
export async function ingestAwb(awb: string): Promise<void> {
  if (looking.has(awb)) return void looking.set(awb, true);
  looking.set(awb, false);
  try {
    await lookUp(awb);
  } finally {
    const again = looking.get(awb);
    looking.delete(awb);
    if (again) await ingestAwb(awb);
  }
}

async function lookUp(awb: string) {
  const n = await (await tmsFor(liveTenant)).ndrByAwb(awb, "background"); // many webhooks at once must not hold up customers
  if (!n || n.status === "closed") return;
  const { conv } = await addNdr(liveTenant, n, "live");
  if (brandFor(n.brand).autoOpen) await openIfBacklog(conv.id);
}
