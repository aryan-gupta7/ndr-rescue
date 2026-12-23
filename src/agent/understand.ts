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
  return {
    // Safety flags count if either reader saw them. Everything else is the LLM's reading, read back to the customer before we act.
    // A yes triggers a write, so the model cannot give one alone: the rules must find no "no" and no doubt in the text.
    reading: { ...r.reading, yes: r.reading.yes && !rules.no && !rules.doubt, doubt: rules.doubt, plainYes: rules.plainYes, familyOrdered: rules.familyOrdered, hello: rules.hello, askOrder: rules.askOrder, askWho: rules.askWho, needsDesk: rules.needsDesk, dayRefused: rules.dayRefused && r.reading.dayOffset === null, optOut: r.reading.optOut || rules.optOut, priceAsk: r.reading.priceAsk || rules.priceAsk, lang: rules.lang === "hi" || rules.lang === "ta" ? rules.lang : (r.reading.lang ?? rules.lang) },
    by: "llm",
    costInr: r.costInr,
  };
}
