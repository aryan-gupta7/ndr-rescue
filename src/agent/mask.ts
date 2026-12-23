import { stripPhones } from "./rules.ts";

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;

/**
 * Removes personal data before text leaves our server. Fails closed: every number of
 * 3+ digits goes, not just the ones that look like phones or pincodes.
 * Messages that carry an address never reach this point (see understand.ts).
 */
export function maskForLlm(text: string, customerName: string): string {
  let t = stripPhones(text).replace(EMAIL, "[EMAIL]").replace(/\d[\d\s-]{1,}\d/g, "[NUM]");
  for (const part of customerName.split(/\s+/)) {
    if (part.length > 2) t = t.replace(new RegExp(`(?<!\\p{L})${part.replace(/[^\p{L}\p{M}]/gu, "")}(?![\\p{L}\\p{M}])`, "giu"), "[NAME]");
  }
  return t;
}

// For the console and logs.
export const maskPhone = (p: string) => (p ? `${"•".repeat(Math.max(p.length - 4, 0))}${p.slice(-4)}` : "");
export const maskName = (n: string) => n.split(/\s+/).map((p, i) => (i === 0 ? p : `${p[0] ?? ""}.`)).join(" ");
export const maskAwb = (a: string) => (a.length > 4 ? `••${a.slice(-4)}` : a);
export const maskAddress = (line1: string, city: string, pincode: string) =>
  [line1 && "••••", city, pincode && `${pincode.slice(0, 3)}•••`].filter(Boolean).join(", ");
/** Hides phone numbers inside free text shown on the console. */
export const maskText = (t: string) =>
  t.replace(/(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, (m) => `••••••${m.slice(-4)}`);

/** Also hides pincodes and the given address parts. Used until the desk takes over a chat. */
export function maskChat(t: string, addressParts: string[]): string {
  let out = maskText(t);
  for (const part of addressParts.flatMap((p) => p.split(",")).map((p) => p.trim()).filter((p) => p.length > 2).sort((a, b) => b.length - a.length)) out = out.replaceAll(part, "••••");
  return out.replace(/(?<!\d)(\d{3})[\s-]?\d{2,3}(?!\d)/g, "$1•••");
}
