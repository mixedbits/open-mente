import { mixUp } from "../session/steps.ts";

/** What to do about a mix-up: trouble with the idea itself. */
export const MIX_UP_ADVICE = "Trouble with the idea itself: your next lesson on it takes this on with another way of seeing it. It clears once your next three graded answers on it are 80% or more.";

/** What to do about a slip: the idea is there, a step went wrong. */
export const SLIP_ADVICE = "Slips in the steps, not in the idea: slow down, write each step, and check it against the one before. Practice catches them.";

/** What to do about a mix-up that comes back in several concepts. */
export const RECURRING_ADVICE = "The same mix-up in several concepts is often one idea behind them: ask the tutor about it in a lesson on any of them. Each clears on its own concept as your answers there improve.";

/**
 * A concept's open mix-ups and slips on its row, in a line (GI4): "Mix-up: the idea that a limit is the value at the
 * point (+1) · 2 slips in the steps". Null when there are none.
 */
export function rowMistakes(openMisconceptions: readonly string[] | undefined, slips: readonly string[] | undefined): string | null {
  const parts: string[] = [];
  const open = openMisconceptions ?? [];
  if (open.length) parts.push(`Mix-up: ${mixUp(open[0]!)}${open.length > 1 ? ` (+${open.length - 1})` : ""}`);
  const slipCount = slips?.length ?? 0;
  if (slipCount) parts.push(`${slipCount} slip${slipCount === 1 ? "" : "s"} in the steps`);
  return parts.length ? parts.join(" · ") : null;
}

/** The row line's hover: each mix-up and slip, and what to do about each kind. */
export function rowMistakesTitle(openMisconceptions: readonly string[] | undefined, slips: readonly string[] | undefined): string {
  const lines: string[] = [];
  if (openMisconceptions?.length) lines.push(...openMisconceptions.map((m) => `Mix-up: ${mixUp(m)}`), MIX_UP_ADVICE);
  if (slips?.length) lines.push(...slips.map((s) => `Slip: ${s}`), SLIP_ADVICE);
  return lines.join("\n");
}
