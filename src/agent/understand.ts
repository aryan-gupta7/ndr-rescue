import { llmEnabled, readByLlm } from "./llm.ts";
import { maskForLlm } from "./mask.ts";
import { amendLine, readByRules, rulesAreEnough } from "./rules.ts";
import type { Field, Reading, State } from "./types.ts";

const FIELDS: (Field | string | null)[] = ["line1", "landmark", "pincode"];

/**
 * Turns a message into a Reading.
 * 1. Rules read it first, on our own server.
 * 2. Simple messages, and any message with an address in it, stop there.
 * 3. Everything else is masked and read by the LLM. If that fails, the rules' reading stands.
 */
export async function understand(text: string, state: State, customerName: string, lastAgentText: string): Promise<{ reading: Reading; by: "rules" | "llm"; costInr: number }> {
  const editing = state.pending?.kind === "address" && /\d|०|௦/.test(text) ? state.pending.line1 : null;
  const asked = FIELDS.includes(state.asking) ? (state.asking as Field) : editing ? "line1" : null;
  const rules = readByRules(text, asked);
  if (editing && rules.line1) rules.line1 = amendLine(editing, rules.line1);
  if (!llmEnabled() || asked || rulesAreEnough(rules, text, !!state.pending)) return { reading: rules, by: "rules", costInr: 0 };

  const r = await readByLlm(maskForLlm(text, customerName), maskForLlm(lastAgentText, customerName));
  if (!r) return { reading: rules, by: "rules", costInr: 0 };
  return {
    // Safety flags count if either reader saw them. Everything else is the LLM's reading, read back to the customer before we act.
    reading: { ...r.reading, optOut: r.reading.optOut || rules.optOut, priceAsk: r.reading.priceAsk || rules.priceAsk, lang: rules.lang === "hi" || rules.lang === "ta" ? rules.lang : (r.reading.lang ?? rules.lang) },
    by: "llm",
    costInr: r.costInr,
  };
}
