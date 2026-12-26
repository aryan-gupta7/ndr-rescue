import { createHash } from "node:crypto";
import { config } from "./config.ts";
import { one } from "./db.ts";
import { TmsClient } from "./tms/client.ts";
import { RateLimiter } from "./tms/limiter.ts";

const clients = new Map<string, TmsClient>();
export const tenantId = (apiKey: string) => createHash("sha256").update(apiKey).digest("hex").slice(0, 16);

/** One client, and so one rate limiter, per TMS key. */
export async function tmsFor(tenant: string): Promise<TmsClient> {
  let c = clients.get(tenant);
  if (!c) {
    const row = await one("select api_key from tenants where id=$1", [tenant]);
    if (!row) throw new Error("Unknown tenant");
    c = new TmsClient(config.tmsBaseUrl, row.api_key, new RateLimiter(28, 10, 60_000, true));
    clients.set(tenant, c);
  }
  return c;
}

export async function registerTenant(apiKey: string): Promise<string> {
  const id = tenantId(apiKey);
  await one("insert into tenants (id, api_key) values ($1,$2) on conflict do nothing", [id, apiKey]);
  return id;
}

/** Tests and the eval use this to plug in a client with no waiting. */
export const setClient = (tenant: string, c: TmsClient) => clients.set(tenant, c);
