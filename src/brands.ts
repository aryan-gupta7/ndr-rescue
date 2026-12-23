import { readFileSync } from "node:fs";
import { config } from "./config.ts";

export interface Brand {
  displayName: string; // what customers see
  prepaid: boolean; // may the agent switch this brand's orders to online payment?
  autoOpen: boolean; // false = chats start only when the desk starts them
  reminderAfterMin: number;
  handoverAfterMin: number;
}

const DEFAULTS = { displayName: null, prepaid: true, autoOpen: true, reminderAfterMin: null, handoverAfterMin: null };
const TYPES: Record<string, string> = { displayName: "string", prepaid: "boolean", autoOpen: "boolean", reminderAfterMin: "number", handoverAfterMin: "number" };

/** A typo in the file must stop the service at start-up, not change behaviour silently for one brand. */
export function parseBrands(raw: Record<string, Record<string, unknown>>) {
  for (const [brand, settings] of Object.entries(raw))
    for (const [k, v] of Object.entries(settings)) {
      if (!(k in TYPES)) throw new Error(`brands.json: unknown setting "${k}" for ${brand}`);
      if (v !== null && typeof v !== TYPES[k]) throw new Error(`brands.json: "${k}" for ${brand} must be a ${TYPES[k]}`);
      if (typeof v === "number" && !(v > 0)) throw new Error(`brands.json: "${k}" for ${brand} must be above 0`);
    }
  return raw;
}

const brands = parseBrands(JSON.parse(readFileSync(new URL("../config/brands.json", import.meta.url), "utf8")));

export function brandFor(name: string): Brand {
  const b: any = { ...DEFAULTS, ...brands.default, ...(Object.hasOwn(brands, name) ? brands[name] : {}) };
  return {
    displayName: b.displayName ?? name,
    prepaid: b.prepaid,
    autoOpen: b.autoOpen,
    reminderAfterMin: b.reminderAfterMin ?? config.reminderAfterMin,
    handoverAfterMin: b.handoverAfterMin ?? config.handoverAfterMin,
  };
}
export const brandNames = () => Object.keys(brands).filter((b) => b !== "default");
/** Shortest wait of any brand, for the first cut in SQL. */
export const shortestWait = () => Math.min(...["", ...brandNames()].map(brandFor).flatMap((b) => [b.reminderAfterMin, b.handoverAfterMin]));
