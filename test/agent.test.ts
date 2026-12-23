import assert from "node:assert/strict";
import { test } from "node:test";
import { maskChat, maskForLlm, maskText } from "../src/agent/mask.ts";
import { carriesAddress, readByRules, readPincode } from "../src/agent/rules.ts";
import { parseReading } from "../src/agent/llm.ts";
import { clock } from "../src/clock.ts";
import { MONDAY } from "./setup.ts";

clock.now = () => MONDAY;

test("opt-out is told apart from other uses of stop", () => {
  for (const t of ["STOP", "stop.", "Stop messaging me", "stop bhejna band karo", "मैसेज मत भेजो", "மெசேஜ் அனுப்பாதீங்க"]) assert.ok(readByRules(t).optOut, t);
  for (const t of ["stop wasting my time", "bus stop ke paas", "drop at the bus stop near SBI", "don't stop the delivery"]) assert.ok(!readByRules(t).optOut, t);
});

test("refusing a slot is not cancelling the order", () => {
  const r = readByRules("shaam ko nahi chahiye, kal subah bhejo");
  assert.deepEqual([r.cancel, r.dayOffset, r.slot], [null, 1, "morning"]);
  assert.equal(readByRules("nahi chahiye, wapas le jao").cancel, "not_wanted");
});

test("kal with a past verb is yesterday", () => {
  assert.equal(readByRules("kal main ghar pe nahi tha, aaj shaam ko bhej do").dayOffset, 0);
  assert.equal(readByRules("kal shaam ko bhej do").dayOffset, 1);
});

test("pincodes: spaces, other digits, wrong length, and phones ignored", () => {
  assert.equal(readPincode("pin 560 038"), "560038");
  assert.equal(readPincode("पिनकोड ८०००१२"), "800012");
  assert.equal(readPincode("pincode 40002"), "40002");
  assert.equal(readPincode("call 98765 43210"), null);
});

test("no phone, pincode, email or name reaches the LLM", () => {
  const out = maskForLlm("I am Asha, call +91 98765-43210 or ८०००१२३४, a.b@x.com, order 4521", "Asha Verma");
  assert.doesNotMatch(out, /\d{3,}|Asha|@x/);
});

test("messages with an address are kept from the LLM altogether", () => {
  for (const t of ["Flat 302, Shanti Apartments", "near SBI ATM", "SBI ATM ke paas", "पिनकोड 400021", "SBI ATM அருகில்"]) assert.ok(carriesAddress(t), t);
  assert.ok(!carriesAddress("order kal bhej do bhaiya"));
});

test("the console hides phone numbers in chat text", () => assert.equal(maskText("call 9876543210"), "call ••••••3210"));

test("the console hides the address in chat text until the desk takes over", () => {
  const out = maskChat("Flat 302, Shanti Apartments, SBI ATM ke paas, 400021. Kal 11 baje", ["Flat 302, Shanti Apartments", "SBI ATM"]);
  assert.equal(out, "••••, ••••, •••• ke paas, 400•••. Kal 11 baje");
});

test("LLM output is checked field by field", () => {
  const r = parseReading({ yes: "true", dayOffset: "1", slot: "midnight", lang: "fr", cancel: "delete all", line1: "x", optOut: true });
  assert.deepEqual([r.yes, r.dayOffset, r.slot, r.lang, r.cancel, r.line1, r.optOut], [false, null, null, null, null, null, true]);
});
