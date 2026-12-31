import type { CourseLoad, Slot } from "./api.ts";

/** Course hours go in quarter hours (CAL14). */
const STEP = 0.25;
const MOST = 80;

/**
 * The learner's study time shared out (CAL14): courses given hours of their own keep them, a course at 0 is paused, and
 * the rest share what is left in proportion to the hours they have now, a quarter hour at a time and at least one each.
 */
export function shareHours(total: number, courses: readonly { id: string; hours: number }[], own: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  const sharing: { id: string; weight: number; steps: number }[] = [];
  let left = Math.floor(total / STEP + 1e-9);
  for (const c of courses) {
    const set = own[c.id];
    if (set !== undefined) {
      out[c.id] = set;
      left -= set / STEP;
    } else sharing.push({ id: c.id, weight: c.hours, steps: 1 });
  }
  left -= sharing.length;
  for (; left >= 1; left--) {
    let next: (typeof sharing)[number] | null = null;
    // The course furthest below its proportion gets the next quarter hour (Webster's method: exact shares stay exact).
    for (const c of sharing) if (c.steps * STEP < MOST && (!next || c.weight / (2 * c.steps + 1) > next.weight / (2 * next.steps + 1))) next = c;
    if (!next) break;
    next.steps++;
  }
  for (const c of sharing) out[c.id] = c.steps * STEP;
  return out;
}

export const slotHours = (slots: readonly Slot[]): number => slots.reduce((sum, s) => sum + (s.minutes || 0), 0) / 60;

/** Hours as people read them: 4, 2.5, 0.75. */
export const hoursLabel = (hours: number): string => `${Math.round(hours * 100) / 100} h`;

/** "90 min" is "1 h 30 min"; nothing under an hour, which the minutes already say. */
export function lengthLabel(minutes: number): string {
  if (!(minutes >= 60)) return "";
  const m = minutes % 60;
  return `${Math.floor(minutes / 60)} h${m ? ` ${m} min` : ""}`;
}

export const validSlot = (s: Slot): boolean => /^\d{2}:\d{2}$/.test(s.start) && Number.isInteger(s.minutes) && s.minutes >= 5 && s.minutes <= 720;

/** Whether a study time shares minutes with another on its day. */
export function overlaps(slots: readonly Slot[], i: number): boolean {
  const from = (s: Slot) => Number(s.start.slice(0, 2)) * 60 + Number(s.start.slice(3, 5));
  const a = slots[i]!;
  return slots.some((b, j) => j !== i && b.weekday === a.weekday && from(a) < from(b) + b.minutes && from(b) < from(a) + a.minutes);
}

/** How a course's end moves: "2 weeks sooner", "5 days later", or nothing when it stays. */
export function finishShift(before: string | null, after: string | null): string {
  if (!before || !after || before === after) return "";
  const days = Math.round((Date.parse(after) - Date.parse(before)) / 86_400_000);
  const n = Math.abs(days);
  const amount = n >= 14 ? `${Math.round(n / 7)} weeks` : `${n} day${n === 1 ? "" : "s"}`;
  return `${amount} ${days < 0 ? "sooner" : "later"}`;
}

/** The hours each course would be saved with; a paused one is 0. */
export function planHours(courses: readonly CourseLoad[], hours: Readonly<Record<string, number>>): { goalId: string; hours: number }[] {
  return courses.map((c) => ({ goalId: c.goalId, hours: hours[c.goalId] ?? c.weeklyHours }));
}
