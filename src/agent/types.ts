import type { Slot } from "../clock.ts";

export type Lang = "en" | "hi" | "hinglish" | "ta";
export const LANGS: Lang[] = ["en", "hi", "hinglish", "ta"];

/** What one customer message says. Filled by the rules, the LLM, or both. */
export interface Reading {
  lang: Lang | null; // null = too short to tell, keep the current language
  optOut: boolean;
  softStop: boolean; // wants fewer messages, or at other times, but still wants the parcel
  abuse: boolean;
  human: boolean;
  yes: boolean;
  no: boolean;
  wantsDelivery: boolean;
  cancel: "not_ordered" | "not_wanted" | null;
  prepaid: boolean;
  priceAsk: boolean; // wants a discount, refund or free delivery
  offTopic: boolean;
  thanks: boolean;
  hello: boolean; // only a greeting
  askOrder: boolean; // what is it, how much do I pay
  askWho: boolean; // who are you, where did you get my number
  needsDesk: boolean; // already paid, wants to collect it: only a person can settle it
  dayRefused: boolean; // rules out a day without giving another
  manyDays: boolean; // names more than one day, so the rules may have picked the wrong one
  manySlots: boolean;
  opensWithNo: boolean; // "no, ...": never the go-ahead for a return, whatever follows
  cash: boolean; // talks about cash, and not about paying online
  cancelSure: boolean; // the rules found the cancellation words themselves; a return needs that or a plain yes
  doubt: boolean; // a maybe, a condition or a question: never a yes
  plainYes: boolean; // nothing in the message but the yes
  familyOrdered: boolean; // names a family member as the one who ordered
  addressWrong: boolean;
  addressOk: boolean;
  dayOffset: number | null;
  slot: Slot | null;
  line1: string | null;
  landmark: string | null;
  pincode: string | null; // digits as typed; may be the wrong length
}

export const emptyReading = (): Reading => ({
  lang: null, optOut: false, softStop: false, abuse: false, human: false, yes: false, no: false, wantsDelivery: false, cancel: null,
  prepaid: false, priceAsk: false, offTopic: false, thanks: false, hello: false, askOrder: false, askWho: false, needsDesk: false, dayRefused: false, manyDays: false, manySlots: false, cancelSure: false, opensWithNo: false, cash: false, doubt: false, plainYes: false, familyOrdered: false, addressWrong: false, addressOk: false,
  dayOffset: null, slot: null, line1: null, landmark: null, pincode: null,
});

export type Action =
  | { kind: "reattempt"; date: string; slot: Slot }
  | { kind: "address"; line1: string; landmark: string; city: string; pincode: string }
  | { kind: "prepaid" }
  | { kind: "rto"; reason: string }
  | { kind: "opt_out" };

export type Field = "line1" | "landmark" | "pincode";

/** The agent's memory for one conversation. Stored as JSON on the conversation row. */
export interface State {
  pending: Action | null; // read back to the customer, waiting for a yes
  asking: Field | "slot" | "when" | "choice" | null; // what our last message asked for
  draft: { date?: string; slot?: Slot; line1?: string; landmark?: string; pincode?: string };
  addressDone: boolean;
  prepaidDone: boolean;
  booked: boolean;
  llmCalls?: number; // model calls spent on this chat
  confused: number; // messages in a row we could not use
}

export const newState = (): State => ({
  pending: null, asking: null, draft: {}, addressDone: false, prepaidDone: false, booked: false, confused: 0,
});
