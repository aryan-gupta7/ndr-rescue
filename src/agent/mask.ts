import { stripPhones } from "./rules.ts";

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;

const SPOKEN = "zero|one|two|three|four|five|six|seven|eight|nine|double|triple|shunya|ek|do|teen|char|chaar|paanch|panch|chhe|che|saat|aath|nau|शून्य|एक|दो|तीन|चार|पाँच|पांच|छह|छः|सात|आठ|नौ|பூஜ்யம்|ஒன்று|இரண்டு|மூன்று|நான்கு|ஐந்து|ஆறு|ஏழு|எட்டு|ஒன்பது";
const SPOKEN_NUMBER = new RegExp(`(?<![\\p{L}\\p{M}])(?:(?:${SPOKEN})[\\s,-]+){3,}(?:${SPOKEN})(?![\\p{L}\\p{M}])`, "giu");
const TIME = /^\d{1,2}(?:[ap]m|st|nd|rd|th|baje|bje|hrs?)$/i;
// Capitalised words that carry meaning and are nobody's name.
const PLAIN = new Set("i ok okay yes no stop cod upi rto otp sms kal aaj subah shaam dopahar today tomorrow morning afternoon evening sunday monday tuesday wednesday thursday friday saturday cancel return please".split(" "));

const NOT_NAMES = new Set("he she it this that who someone somebody everyone nobody we you they there home delivery parcel order address courier payment cash online money bhai bhaiya sir madam evening ghar koi woh wo ye yeh main maine mujhe aap tum hum isko usko day time noon night parso shift office work wife husband brother sister son daughter mother father mom dad maid guard neighbour neighbor watchman".split(" "));

const KIN = /((?<![\p{L}\p{M}])(?:(?:my|mera|mere|meri|en|मेरा|मेरे|मेरी|என்) (?:husband|wife|brother|sister|son|daughter|friend|father|mother|bhai|behen|pati|biwi|beta|beti|पति|पत्नी|भाई|बहन|बेटा|बेटी|கணவர்|மனைவி|தம்பி|அண்ணன்|அக்கா|தங்கை)|(?:my |his |her |mera |मेरा |உன் |என் )?(?:name is|naam|नाम|பெயர்))\s+(?:is |hai )?)([\p{L}\p{M}]+)/giu;
const KIN_NEXT = /^(?:coming|going|out|away|sick|ill|busy|working|sleeping|available|in\w*|is|will|was|has|had|can|said|says|told|ordered|did|may|at|in|on|to|and|or|who|s|s place|there|here|alone|not|also|only|ko|se|ne|ka|ke|ki|kal|aaj|bhi|hi|hai|hain|tha|thi|nahi|nahin|lega|legi|le|aa|rahega|rahegi|rahenge|hoga|hogi|to|toh|par|pe|mein|me|kitta|irukk\w*|irupp\w*|vaang\w*|dhan|dhaan|innaikku|naalaikku|को|से|ने|का|के|की|कल|आज|भी|ही|है|हैं|था|थी|नहीं|लेगा|लेंगे|घर|रहेगा|रहेंगे|रहेंगी|होगा|होंगे|இல்ல.*|இருக்க.*|இருப்ப.*|வாங்க.*|கிட்ட|நாளை.*|இன்ன.*|தான்|வீட்ட.*)$/iu;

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
  // The word after "my husband", "my sister", "name is", unless it is an everyday word.
  t = t.replace(KIN, (m, who: string, n: string) => (KIN_NEXT.test(n) || PLAIN.has(n.toLowerCase()) || NOT_NAMES.has(n.toLowerCase()) ? m : `${who.trimEnd()} [NAME]`));
  // "andheri east", "in whitefield there": the place, not the side of town.
  t = t.replace(/(?<!\p{L})\p{L}{4,}(?=\s+(?:east|west)(?!\p{L}))/giu, "[PLACE]").replace(/((?:stay|live|staying|living|shifted) (?:in|at|to)|(?:rehta|rehti|rehte) hoon) (?:\p{L}+\s?){1,3}?(?=\s|$)/giu, "$1 [PLACE] ");
  t = t.replace(/(?<=(?:name is|naam|नाम|பெயர்) \[NAME\] )(?!(?:hai|hain|is|and|है|और|மற்றும்)(?![\p{L}\p{M}]))[\p{L}\p{M}]+/giu, "[NAME]");
  t = t.replace(/(?<![\p{L}\p{M}])(?!(?:main|mai|मैं|kaun|कौन|yaar|kya|क्या|naan|wahi|sach)(?![\p{L}\p{M}]))[\p{L}\p{M}]{3,}(?=\s+(?:(?:bol|baat kar) rah[aie]|speaking|pesur\w*|बोल रह|बात कर रह|பேசுற|பேசறே))/giu, "[NAME]").replace(/((?<!\p{L})(?:this is|give it to|hand it to) )(?!(?:the|my|a|an|not|for|your|me|him|her|them|what|very|too|so|wrong|right|fine|ok|it|security|guard|neighbou?r|watchman|someone|anyone)(?!\p{L}))\p{L}{3,}/giu, "$1[NAME]");
  t = t.replace(/(?<![\p{L}\p{M}])[\p{L}\p{M}]{4,}(?=\s+(?:me|mein|mai|में)\s+(?:reht[aie]|रहत))/giu, "[PLACE]");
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
  t.replace(EMAIL, "••••@••••").replace(SPOKEN_NUMBER, "••••••").replace(/(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, (m) => `••••••${m.slice(-4)}`);

/** Also hides pincodes and the given address parts. Used until the desk takes over a chat. */
export function maskChat(t: string, addressParts: string[]): string {
  let out = maskText(t);
  for (const part of addressParts.flatMap((p) => p.split(",")).map((p) => p.trim()).filter((p) => p.length > 2).sort((a, b) => b.length - a.length)) out = out.replaceAll(part, "••••");
  return out.replace(/(?<!\d)(\d{3})[\s-]?\d{2,3}(?!\d)/g, "$1•••");
}
