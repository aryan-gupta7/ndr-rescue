// All "now" and IST date arithmetic lives here, so tests can fix the clock.
export const clock = { now: () => Date.now() };

const IST_MS = 5.5 * 3600_000;
const DAY_MS = 86_400_000;
export const SLOTS = ["morning", "afternoon", "evening"] as const;
export type Slot = (typeof SLOTS)[number];
// Hour (IST) after which a slot can no longer be booked for the same day. Our assumption: the TMS does not say.
const SLOT_ENDS: Record<Slot, number> = { morning: 12, afternoon: 16, evening: 20 };

export const istDate = (offsetDays = 0) => new Date(clock.now() + IST_MS + offsetDays * DAY_MS).toISOString().slice(0, 10);
export const istHour = () => new Date(clock.now() + IST_MS).getUTCHours();
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
export const offsetOf = (date: string) => Math.round((Date.parse(date) - Date.parse(istDate())) / DAY_MS);

export type DateProblem = "past" | "too_far" | "sunday" | "slot_over";

export function dateProblem(date: string, slot?: Slot | null): DateProblem | null {
  const off = offsetOf(date);
  if (off < 0) return "past";
  if (weekday(date) === 0) return "sunday";
  if (off > 3) return "too_far";
  if (off === 0 && istHour() >= SLOT_ENDS[slot ?? "evening"]) return "slot_over";
  return null;
}

export const validDates = () => [0, 1, 2, 3].map((d) => istDate(d)).filter((d) => !dateProblem(d));
