import { stripPhones } from "./rules.ts";

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;

const SPOKEN = "zero|one|two|three|four|five|six|seven|eight|nine|double|triple|shunya|ek|do|teen|char|chaar|paanch|panch|chhe|che|saat|aath|nau|शून्य|एक|दो|तीन|चार|पाँच|पांच|छह|छः|सात|आठ|नौ|பூஜ்யம்|ஒன்று|இரண்டு|மூன்று|நான்கு|ஐந்து|ஆறு|ஏழு|எட்டு|ஒன்பது";
const SPOKEN_NUMBER = new RegExp(`(?<![\\p{L}\\p{M}])(?:(?:${SPOKEN})[\\s,-]+){3,}(?:${SPOKEN})(?![\\p{L}\\p{M}])`, "giu");
const TIME = /^\d{1,2}(?:[ap]m|st|nd|rd|th|baje|bje|hrs?)$/i;
// Capitalised words that carry meaning and are nobody's name.
const PLAIN = new Set("i ok okay yes no stop cod upi rto otp sms kal aaj subah shaam dopahar today tomorrow morning afternoon evening sunday monday tuesday wednesday thursday friday saturday cancel return please".split(" "));

const NOT_NAMES = new Set("he she it this that who someone somebody everyone nobody we you they there home delivery parcel order address courier payment cash online money bhai bhaiya sir madam evening ghar koi woh wo ye yeh main maine mujhe aap tum hum isko usko day time noon night parso shift office work wife husband brother sister son daughter mother father mom dad maid guard neighbour neighbor watchman".split(" "));

/**
 * Removes personal data before text leaves our server. Fails closed: every number of 3+ digits, every
 * code that mixes letters and digits, and every capitalised word inside a sentence goes, known or not.
 * Messages that carry an address never reach this point (see understand.ts).
 */
export function maskForLlm(text: string, customerName: string): string {
  let t = text.replace(EMAIL, "[EMAIL]").replace(/[\w.-]+\s?@\s?[\w-]+/g, "[ID]").replace(/[\w.]+(?:\s(?:dot|at)\s[\w.]+){2,}/gi, "[EMAIL]");
  t = stripPhones(t).replace(SPOKEN_NUMBER, "[NUM]");
  t = t.replace(/(?<![\p{L}\d[])(?=[A-Za-z\d/-]*\d)(?=[A-Za-z\d/-]*[A-Za-z])[A-Za-z\d][A-Za-z\d/-]*/gu, (m) => (TIME.test(m) ? m : "[CODE]"));
  t = t.replace(/\d[\d\s.,/_-]*\d/g, (m) => (m.replace(/\D/g, "").length > 2 ? "[NUM]" : m));
  for (const part of customerName.split(/\s+/)) {
    if (part.length > 2) t = t.replace(new RegExp(`(?<!\\p{L})${part.replace(/[^\p{L}\p{M}]/gu, "")}(?![\\p{L}\\p{M}])`, "giu"), "[NAME]");
  }
  // "Call my husband Ramesh": a capital inside a sentence is most likely a name. All-caps shouting is left alone.
  if (/[a-z]/.test(t)) t = t.replace(/(?<=[\p{L}\p{M}\d,\]]\s+)(?<!\[)\b[A-Z][a-z]+\b/gu, (m) => (PLAIN.has(m.toLowerCase()) ? m : "[NAME]"));
  // Sentence starts and capitals: "Ramesh will collect it", "MY HUSBAND RAMESH".
  t = t.replace(/(?:^|[.!?]\s+)([A-Z][\p{L}]+)(?=\s+(?:will|is|can|has|and|ko|se|ka|ke|ji|bhai|sir|kitta)\b)/gu, (m, n) => (PLAIN.has(n.toLowerCase()) || NOT_NAMES.has(n.toLowerCase()) ? m : m.replace(n, "[NAME]")));
  t = t.replace(new RegExp(`\\b((?:my|mera|mere|meri|en) (?:husband|wife|brother|sister|son|daughter|friend|father|mother|bhai|pati|biwi)) (?!will\\b|is\\b|ko\\b|se\\b|has\\b|ordered\\b)([A-Z]\\p{L}+)`, "giu"), (m, who, n) => (/^\p{Lu}/u.test(n) && !PLAIN.has(n.toLowerCase()) ? `${who} [NAME]` : m));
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
  t.replace(EMAIL, "••••@••••").replace(/(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, (m) => `••••••${m.slice(-4)}`);

/** Also hides pincodes and the given address parts. Used until the desk takes over a chat. */
export function maskChat(t: string, addressParts: string[]): string {
  let out = maskText(t);
  for (const part of addressParts.flatMap((p) => p.split(",")).map((p) => p.trim()).filter((p) => p.length > 2).sort((a, b) => b.length - a.length)) out = out.replaceAll(part, "••••");
  return out.replace(/(?<!\d)(\d{3})[\s-]?\d{2,3}(?!\d)/g, "$1•••");
}
