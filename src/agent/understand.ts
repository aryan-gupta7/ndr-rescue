import { llmEnabled, readByLlm } from "./llm.ts";
import { maskForLlm } from "./mask.ts";
import { amendLine, readByRules, rulesAreEnough } from "./rules.ts";
import type { Field, Reading, State } from "./types.ts";

const FIELDS: (Field | string | null)[] = ["line1", "landmark", "pincode"];

/** What we last asked, as a fixed label. Our own text can hold the customer's address, so it is never sent. */
export function questionLabel(state: State, reason: string): string {
  if (state.booked) return "delivery_is_booked";
  if (state.pending) return `confirm_${state.pending.kind}`;
  return state.asking ? `ask_${state.asking}` : `opening_${reason}`;
}

/**
 * Turns a message into a Reading.
 * 1. Rules read it first, on our own server.
 * 2. Simple messages, and any message with an address in it, stop there.
 * 3. Everything else is masked and read by the LLM. If that fails, the rules' reading stands.
 */
export async function understand(text: string, state: State, c: { customerName: string; reason: string; localOnly: boolean }): Promise<{ reading: Reading; by: "rules" | "llm"; costInr: number }> {
  const editing = state.pending?.kind === "address" && /\d|०|௦/.test(text) ? state.pending.line1 : null;
  const asked = FIELDS.includes(state.asking) ? (state.asking as Field) : editing ? "line1" : null;
  const rules = readByRules(text, asked);
  if (editing && rules.line1) rules.line1 = amendLine(editing, rules.line1);
  // While we are collecting an address, any message may be one, so none of them leave our server.
  const mayBeAddress = asked || (c.reason === "ADDRESS_ISSUE" && !state.addressDone && !state.pending);
  if (!llmEnabled() || c.localOnly || mayBeAddress || rulesAreEnough(rules, text, !!state.pending)) return { reading: rules, by: "rules", costInr: 0 };

  const r = await readByLlm(maskForLlm(text, c.customerName), questionLabel(state, c.reason));
  if (!r) return { reading: rules, by: "rules", costInr: 0 };
  return { reading: merge(rules, r.reading, !!state.pending), by: "llm", costInr: r.costInr };
}

/**
 * Two readings of one message, field by field. The rules only speak up when they recognise the exact words, so a day,
 * a slot or an opt-out they found stands. The model is better at what the customer means, so intent is mostly its call.
 * Where a mistake cannot be undone, both have to fit.
 */
export function merge(rules: Reading, llm: Reading, pending: boolean): Reading {
  const aside = llm.offTopic && !llm.wantsDelivery && !rules.slot; // "will it rain tomorrow?" is not a delivery day
  const dayOffset = aside ? null : (rules.dayOffset ?? (rules.dayRefused ? null : llm.dayOffset));
  const slot = rules.slot ?? llm.slot;
  const saysWhen = dayOffset !== null || slot !== null;
  const wantsDelivery = rules.wantsDelivery || llm.wantsDelivery;
  // The rules saw "don't return it" or "I want it": never offer a return on the model's word alone.
  const cancel = llm.cancel && !rules.cancel && rules.wantsDelivery ? null : llm.cancel;
  return {
    ...rules, // everything about addresses comes from here: the model never sees them
    lang: rules.lang === "hi" || rules.lang === "ta" ? rules.lang : (llm.lang ?? rules.lang),
    // Final, so the model alone is enough only when nothing else in the message speaks against it.
    optOut: rules.optOut || (llm.optOut && !llm.abuse && !rules.abuse && !wantsDelivery && !saysWhen),
    abuse: rules.abuse || llm.abuse,
    human: rules.human || (llm.human && !saysWhen),
    // A yes triggers a write. The model may recognise one, but not against a "no" or a doubt the rules found.
    yes: rules.yes || (pending && llm.yes && !rules.no && !rules.doubt),
    // "No cashback, still switch it to online" has a "no" in it, but not to our question.
    no: (rules.no && !(llm.prepaid && !llm.no)) || (pending && llm.no),
    cancel,
    prepaid: llm.prepaid || (rules.prepaid && !llm.cancel),
    priceAsk: llm.priceAsk || (rules.priceAsk && !llm.prepaid && !llm.cancel),
    offTopic: llm.offTopic,
    thanks: rules.thanks || llm.thanks,
    addressWrong: rules.addressWrong || llm.addressWrong,
    addressOk: rules.addressOk || llm.addressOk,
    wantsDelivery, dayOffset, slot,
  };
}
