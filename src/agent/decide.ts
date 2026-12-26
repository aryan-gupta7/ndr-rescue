import { dateProblem, istDate, validDates, type DateProblem } from "../clock.ts";
import { dayName, has, say, slotName, type Key } from "./copy.ts";
import { emptyReading, newState, type Action, type Lang, type Reading, type State } from "./types.ts";

/** What the state machine needs to know about the shipment. */
export interface Facts {
  reason: string;
  remark: string;
  brand: string;
  item: string;
  city: string;
  line1: string;
  pincode: string;
  prepaidAllowed: boolean;
  cod: number; // rupees due at the door, 0 when nothing is
}
export type PinCheck = "ok" | "bad_format" | "not_served" | null;

export interface Decision {
  state: State;
  replies: string[];
  /** Confirmed by the customer: write this to the TMS now. */
  action?: Action;
  /** Ends the agent's part of the chat. */
  end?: "opt_out" | "abuse" | "handover";
  why?: string;
}

const CONFUSED_LIMIT = 3;
/** Handovers the agent may take back when the customer returns with something it can use. */
export const SOFT_HANDOVER = { silent: "No reply after one reminder", unclear: "Agent could not understand the customer", unconfirmed: "Customer did not confirm after several tries" };
// Pincode prefixes of the pilot cities, to notice when a new pincode belongs to another city.
// Three digits, because two cover whole regions (22 is Lucknow but also Varanasi). Anywhere else keeps the city on file.
const PIN_CITY: Record<string, string> = { "110": "Delhi", "226": "Lucknow", "302": "Jaipur", "400": "Mumbai", "411": "Pune", "500": "Hyderabad", "560": "Bengaluru", "600": "Chennai", "641": "Coimbatore", "800": "Patna" };
export const cityFor = (pincode: string, onFile: string) => PIN_CITY[pincode.slice(0, 3)] ?? onFile;

export function opening(f: Facts, lang: Lang): string {
  const key = f.reason === "COD_NOT_READY" && !f.prepaidAllowed ? "open_CASH_ONLY" : `open_${f.reason}`;
  const v = { brand: f.brand, item: f.item };
  return `${say(has(key) ? key : "open_CUSTOMER_NOT_REACHABLE", lang, v)}\n${say("stop_line", lang)}`;
}

/**
 * One customer message in, one decision out. No I/O, no AI, no clock other than clock.ts.
 * `pin` is the TMS's answer for the pincode in this message, if there was one.
 */
export function decide(prev: State, r: Reading, f: Facts, lang: Lang, pin: PinCheck): Decision {
  const s: State = structuredClone(prev);
  const t = (k: Key, v: Record<string, string> = {}) => say(k, lang, { brand: f.brand, item: f.item, ...v });
  const out = (...replies: string[]): Decision => ({ state: s, replies: [replies.filter(Boolean).join(" ")] });
  const handover = (why: string, first = ""): Decision => {
    s.pending = null;
    return { ...out(first, t("handover")), end: "handover", why };
  };

  // This brand takes cash only: say so, then carry on with a new slot.
  const cashOnly = r.prepaid && !f.prepaidAllowed && !r.optOut;
  if (cashOnly) r = { ...r, prepaid: false, wantsDelivery: true };

  const saysAddress = !!(r.line1 || r.landmark || r.pincode);
  const saysWhen = r.dayOffset !== null || r.slot !== null;
  const actionable = saysAddress || saysWhen || r.cancel || r.prepaid || r.wantsDelivery || r.addressWrong || r.addressOk;

  // 1. Safety first. These win over anything else in the message.
  if (r.optOut) {
    s.pending = null;
    return { state: s, replies: [t("opted_out")], action: { kind: "opt_out" }, end: "opt_out" };
  }
  if (r.human) return handover("Customer asked for a person");
  if (r.needsDesk) return handover("Customer says it is paid, or wants to collect it");
  if (r.abuse && !actionable && !r.yes) {
    s.pending = null;
    return { ...out(t("abuse_close")), end: "abuse" };
  }

  // Plain questions about the parcel or about us: answer, then carry on where we were.
  const info = [r.askWho && t("about_me"), r.askOrder && t("about_item"), r.askOrder && f.cod > 0 && !s.prepaidDone && t("about_amount", { amount: String(f.cod) })].filter(Boolean).join(" ");

  // 2. A re-attempt is booked once. Any change after that is the desk's call.
  if (s.booked) {
    const { date, slot } = s.draft;
    const sameSlot = (r.dayOffset === null || istDate(r.dayOffset) === date) && (r.slot === null || r.slot === slot);
    const wantsChange = saysAddress || r.addressWrong || !!r.cancel || r.no || r.dayRefused || (saysWhen && !sameSlot);
    if (wantsChange) return handover("Customer wants to change a booked delivery");
    if (r.priceAsk) return out(t("no_price_promise"));
    if (r.prepaid) return handover("Customer wants to pay online after booking");
    if (info) return out(info);
    if (r.thanks || r.yes) return out(t("welcome"));
    return out(t("already_booked", { day: dayName(date!, lang), slot: slotName(slot!, lang) }));
  }

  const lead = [r.softStop && t("how_to_stop"), info, r.priceAsk && t("no_price_promise"), cashOnly && t("prepaid_off")].filter(Boolean).join(" ");
  if (r.priceAsk && !actionable && !s.pending) {
    s.asking = "choice";
    return out(lead);
  }

  // 3. Answer to a read-back.
  if (s.pending) {
    const p = s.pending;
    const changesIt =
      (p.kind === "reattempt" && ((r.dayOffset !== null && istDate(r.dayOffset) !== p.date) || (r.slot !== null && r.slot !== p.slot))) ||
      (p.kind === "reattempt" && r.dayRefused) ||
      (p.kind === "address" && ((r.line1 && r.line1 !== p.line1) || (r.landmark && r.landmark !== p.landmark) || (r.pincode && r.pincode !== p.pincode))) ||
      (p.kind !== "rto" && !!r.cancel) ||
      (p.kind === "rto" && (r.wantsDelivery || r.prepaid)) ||
      (p.kind !== "address" && (saysAddress || r.addressWrong)) ||
      (p.kind !== "prepaid" && p.kind !== "rto" && r.prepaid) ||
      (p.kind === "prepaid" && saysWhen && !r.yes);
    // Asking for the return a second time counts as a yes: "If they insist, we mark RTO. Don't fight."
    // The rules must have seen it too, so the model alone cannot send a parcel back.
    const insists = !!r.cancel && r.cancelSure && !r.opensWithNo && !r.dayRefused && !r.doubt && !r.familyOrdered;
    // A return cannot be undone, so it needs a yes with nothing else in it. "Yes, my brother ordered it" is not one.
    if (p.kind === "rto" && !changesIt && !insists && ((r.yes && !r.plainYes) || r.familyOrdered || r.cancel)) {
      s.pending = null;
      s.asking = "choice";
      return out(lead, t("which_one"));
    }
    if (p.kind === "reattempt" && r.yes && !changesIt && dateProblem(p.date, p.slot)) {
      s.pending = null; // the slot has passed since we asked
      return collectWhen();
    }
    if (r.yes && !r.no && !changesIt && !r.priceAsk) {
      if (p.kind === "prepaid" && saysWhen) mergeWhen();
      s.pending = null;
      s.asking = null;
      s.confused = 0;
      return { state: s, replies: [], action: p };
    }
    if (p.kind === "rto" && insists && !r.priceAsk) {
      s.pending = null;
      return { state: s, replies: [], action: p };
    }
    if (!changesIt) {
      if (r.no) {
        s.pending = null;
        s.asking = null;
        if (p.kind === "reattempt") s.draft = { ...s.draft, date: undefined, slot: undefined };
        if (p.kind === "address") s.draft = { date: s.draft.date, slot: s.draft.slot };
        if (p.kind === "rto") return out(lead, t("ask_when", { days: days() }));
        return out(lead, t("what_to_change"));
      }
      if (!info && !r.hello && ++s.confused >= CONFUSED_LIMIT) return handover(SOFT_HANDOVER.unconfirmed);
      return out(lead, r.offTopic ? t("off_topic") : "", readBack(p));
    }
    if (p.kind === "reattempt" && r.dayRefused) s.draft.date = undefined;
    s.pending = null; // something changed: work out the new plan and read it back again
  }

  // 4. Work out what the customer wants now.
  mergeWhen();
  if (r.line1) s.draft.line1 = r.line1;
  if (r.landmark) s.draft.landmark = r.landmark;

  if (r.cancel) return propose({ kind: "rto", reason: r.cancel === "not_ordered" ? "Customer says not ordered" : "Customer no longer wants it" });

  let pinNote = "";
  if (r.pincode) {
    if (pin === "ok") s.draft.pincode = r.pincode;
    else {
      s.draft.pincode = undefined;
      pinNote = t(pin === "not_served" ? "pin_not_served" : "pin_format", { pincode: r.pincode });
    }
  }

  if (r.addressOk) s.addressDone = true;
  const addressStarted = !!(s.draft.line1 || s.draft.landmark || s.draft.pincode || pinNote);
  const needsAddress = !s.addressDone && (f.reason === "ADDRESS_ISSUE" || addressStarted || r.addressWrong);
  if (r.addressWrong || saysAddress) s.addressDone = false;

  if (r.prepaid && !s.prepaidDone) return propose({ kind: "prepaid" });

  if ((needsAddress || r.addressWrong) && (addressStarted || r.addressWrong || saysWhen || r.wantsDelivery || r.yes)) return collectAddress();

  if (r.dayRefused && !saysWhen) return collectWhen();
  if (s.draft.date || s.draft.slot || r.wantsDelivery || s.addressDone || s.prepaidDone) {
    if (!saysWhen && !r.wantsDelivery && !r.addressOk && s.asking === "when" && !r.yes) return confused();
    return collectWhen();
  }

  // 5. Nothing usable. A bare "yes" to an either/or question lands here too.
  if (r.yes && f.reason !== "CUSTOMER_REFUSED" && (f.reason !== "COD_NOT_READY" || !f.prepaidAllowed) && s.asking !== "choice") return collectWhen();
  return confused();

  // ---- helpers ----
  function days() {
    return validDates().map((d) => dayName(d, lang)).join(", ");
  }
  function mergeWhen() {
    if (r.dayOffset !== null) s.draft.date = istDate(r.dayOffset);
    if (r.slot) s.draft.slot = r.slot;
  }
  function readBack(a: Action): string {
    if (a.kind === "reattempt") return t("confirm_reattempt", { day: dayName(a.date, lang), slot: slotName(a.slot, lang) });
    if (a.kind === "address") return t("confirm_address", { ...a });
    if (a.kind === "prepaid") return t("confirm_prepaid");
    if (a.kind === "rto") return t(a.reason.includes("not ordered") ? "confirm_rto_not_ordered" : "confirm_rto_not_wanted");
    return "";
  }
  function propose(a: Action): Decision {
    s.pending = a;
    s.asking = null;
    s.confused = 0;
    return out(lead, readBack(a));
  }
  function collectAddress(): Decision {
    s.confused = 0;
    const d = s.draft;
    // The courier only needed a landmark: keep the street and pincode we already have.
    const landmarkOnly = /landmark/i.test(f.remark) && !!d.landmark && !d.line1 && !d.pincode && !pinNote;
    // The street is fine and only the pincode was wrong.
    const line1 = d.line1 ?? (landmarkOnly ? f.line1 : undefined);
    const pincode = d.pincode ?? (landmarkOnly ? f.pincode : undefined);
    if (pinNote) {
      s.asking = "pincode";
      return out(lead, pinNote);
    }
    if (!line1) {
      s.asking = "line1";
      return out(lead, t("ask_line1"));
    }
    if (!d.landmark) {
      s.asking = "landmark";
      return out(lead, t("ask_landmark"));
    }
    if (!pincode) {
      s.asking = "pincode";
      return out(lead, t("ask_pincode"));
    }
    return propose({ kind: "address", line1, landmark: d.landmark, city: cityFor(pincode, f.city), pincode });
  }
  function collectWhen(note = ""): Decision {
    const { date, slot } = s.draft;
    s.confused = 0;
    if (!date) {
      s.asking = "when";
      return out(lead, note, t("ask_when", { days: days() }));
    }
    const problem: DateProblem | null = dateProblem(date, slot);
    if (problem) {
      s.draft.date = undefined;
      s.asking = "when";
      return out(lead, t(`bad_${problem}`), t("ask_when", { days: days() }));
    }
    if (!slot) {
      s.asking = "slot";
      return out(lead, t("ask_slot", { day: dayName(date, lang) }));
    }
    return propose({ kind: "reattempt", date, slot });
  }
  function confused(): Decision {
    const fine = !!info || r.hello;
    if (!fine && ++s.confused >= CONFUSED_LIMIT) return handover(SOFT_HANDOVER.unclear);
    const first = r.offTopic ? t("off_topic") : r.yes || r.thanks || fine ? "" : t("unclear");
    let ask: string;
    if (s.asking === "line1" || s.asking === "landmark" || s.asking === "pincode") ask = t(`ask_${s.asking}`);
    else if (s.asking === "choice" || (f.reason === "CUSTOMER_REFUSED" && !s.asking)) ask = t("which_one");
    else if (f.reason === "COD_NOT_READY" && f.prepaidAllowed && !s.asking) ask = t("online_or_cash");
    else if (f.reason === "ADDRESS_ISSUE" && !s.addressDone) {
      s.asking = "line1";
      ask = t("ask_line1");
    } else {
      s.asking = "when";
      ask = t("ask_when", { days: days() });
    }
    return out(lead, first, ask);
  }
}

/** The next question when the agent gets a chat back from the desk. Old read-backs and half-filled answers are gone. */
export function resume(f: Facts, lang: Lang, done: Pick<State, "addressDone" | "prepaidDone">): Decision {
  const d = decide({ ...newState(), addressDone: done.addressDone, prepaidDone: done.prepaidDone, asking: done.prepaidDone || done.addressDone ? "when" : null }, { ...emptyReading(), thanks: true }, f, lang, null);
  d.state.confused = 0;
  return d;
}

/** What to say once the TMS has accepted a write, and what to ask next. */
export function afterWrite(s: State, a: Action, f: Facts, lang: Lang, link: string): string {
  const t = (k: Key, v: Record<string, string> = {}) => say(k, lang, { brand: f.brand, item: f.item, ...v });
  if (a.kind === "reattempt") {
    s.booked = true;
    s.draft = { date: a.date, slot: a.slot };
    return t("done_reattempt", { day: dayName(a.date, lang), slot: slotName(a.slot, lang) });
  }
  if (a.kind === "rto") return t("done_rto");
  if (a.kind === "opt_out") return "";

  // An address or payment change does not move the parcel. It still needs a delivery slot.
  if (a.kind === "address") s.addressDone = true;
  if (a.kind === "prepaid") s.prepaidDone = true;
  const done = a.kind === "address" ? t("done_address") : t("done_prepaid", { link });
  const { date, slot } = s.draft;
  if (a.kind === "prepaid" && f.reason === "ADDRESS_ISSUE" && !s.addressDone) {
    s.asking = "line1";
    return `${done} ${t("ask_line1")}`;
  }
  if (date && slot && !dateProblem(date, slot)) {
    s.pending = { kind: "reattempt", date, slot };
    return `${done} ${t("confirm_reattempt", { day: dayName(date, lang), slot: slotName(slot, lang) })}`;
  }
  s.asking = "when";
  return `${done} ${t("ask_when", { days: validDates().map((d) => dayName(d, lang)).join(", ") })}`;
}
