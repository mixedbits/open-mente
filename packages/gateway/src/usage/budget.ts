import { prepareWindowOf, type Config, type PrepareWindow } from "../config.ts";
import type { Db } from "../state/db.ts";
import { usageTotals } from "./ledger.ts";
import { rangeBounds } from "./ranges.ts";

/** Warn at this share of the monthly budget (DESIGN §13.4). */
export const BUDGET_WARN_AT = 0.8;

export interface BudgetStatus {
  /** null: no budget set. */
  budgetUsd: number | null;
  spentUsd: number;
  /** Calls this month with no known price, so not in `spentUsd`. */
  unpricedCalls: number;
  /** spent / budget, or null without a budget. */
  fraction: number | null;
  state: "none" | "ok" | "warning" | "reached";
  /** Start of the budget month (local midnight on the 1st, as UTC). */
  monthStart: string;
  /** Old boolean form, true unless the window is off. */
  prepareAhead: boolean;
  /** How far ahead lessons are built in the background (BA1). */
  prepareWindow: PrepareWindow;
  /** Whether the gateway may spend on its own right now: prepare-ahead is on and the budget isn't reached. */
  backgroundAllowed: boolean;
}

export function budgetStatus(db: Db, config: Config, timeZone: string, now = new Date()): BudgetStatus {
  const { from, to } = rangeBounds("month", now, timeZone);
  const totals = usageTotals(db, { from, to });
  const budget = config.usage.monthlyBudgetUsd ?? null;
  const fraction = budget === null ? null : budget === 0 ? (totals.costUsd > 0 ? Infinity : 1) : totals.costUsd / budget;
  const state = fraction === null ? "none" : fraction >= 1 ? "reached" : fraction >= BUDGET_WARN_AT ? "warning" : "ok";
  const prepareWindow = prepareWindowOf(config);
  const prepareAhead = prepareWindow !== "off";
  return {
    budgetUsd: budget,
    spentUsd: totals.costUsd,
    unpricedCalls: totals.unpricedCalls,
    fraction: fraction === Infinity ? 1 : fraction,
    state,
    monthStart: from,
    prepareAhead,
    prepareWindow,
    backgroundAllowed: prepareAhead && state !== "reached",
  };
}
