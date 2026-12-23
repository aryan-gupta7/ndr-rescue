import { clock } from "./clock.ts";
import { one } from "./db.ts";

export type Source = "agent" | "tms" | "ops" | "system";

/** The per-shipment timeline. `ok` is null for things that neither worked nor failed. Never put unmasked personal data in `detail`. */
export const logEvent = (conversationId: string, source: Source, event: string, detail = "", ok: boolean | null = null) =>
  one("insert into events (conversation_id, source, event, detail, ok, at) values ($1,$2,$3,$4,$5,$6)", [conversationId, source, event, detail, ok, new Date(clock.now())]);
