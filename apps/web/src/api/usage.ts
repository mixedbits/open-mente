import { call, send } from "./http.ts";
import type { Role } from "./setup.ts";

// ---------- usage & cost (DESIGN §13) ----------

export interface UsageTotals {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  tokens: number;
  costUsd: number;
  /** Hosted calls with no known price: not in costUsd. */
  unpricedCalls: number;
}

export interface UsageGroup extends UsageTotals {
  key: string;
  label: string;
}

export interface ModelCall {
  ts: string;
  purpose: string | null;
  role: string | null;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  durationMs: number;
  status: "ok" | "error" | "cancelled";
  fallback: boolean;
  background: boolean;
  goalId: string | null;
  costUsd: number | null;
}

export type UsageRange = "week" | "month" | "30d" | "all";

export interface UsageReport {
  range: UsageRange;
  timeZone: string;
  totals: UsageTotals;
  byDay: UsageGroup[];
  byRole: UsageGroup[];
  byPurpose: UsageGroup[];
  /** By feature (standing, connections, library…); the empty key is core learning. */
  byFeature: UsageGroup[];
  byModel: UsageGroup[];
  byGoal: UsageGroup[];
  byLearner: UsageGroup[];
  recent: ModelCall[];
}

export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  source: "builtin" | "openrouter" | "custom" | "local";
  asOf: string | null;
}

export interface ModelPrice {
  ref: string;
  inUse: boolean;
  price: Price | null;
}

export const getUsage = (range: UsageRange) => call<UsageReport>(`/api/usage?range=${range}`);
export const getGoalUsage = (slug: string) => call<{ totals: UsageTotals }>(`/api/goals/${encodeURIComponent(slug)}/usage`).then((r) => r.totals);
export const getPrices = () => call<{ builtinAsOf: string; models: ModelPrice[] }>("/api/usage/prices");
export const setPrice = (ref: string, price: { input: number; output: number } | null) => send<{ ok: true }>("PUT", "/api/usage/prices", { ref, price });

export interface Estimate {
  tokens: [number, number];
  /** null when a model in the estimate has no known price. */
  costUsd: [number, number] | null;
  unpriced: string[];
  /** Models in the estimate that cost nothing (on this computer, or priced at $0). */
  free: string[];
  calibrated: boolean;
  models: Partial<Record<Role, string>>;
}

export interface GoalEstimate {
  plan: Estimate;
  session: Estimate;
  /** Finishing the current roadmap (draft or approved); null without one. */
  roadmap: (Estimate & { sessions: [number, number]; hours: number; planStatus: "draft" | "approved" }) | null;
  spent: UsageTotals;
}

export interface BudgetStatus {
  budgetUsd: number | null;
  spentUsd: number;
  unpricedCalls: number;
  fraction: number | null;
  state: "none" | "ok" | "warning" | "reached";
  monthStart: string;
  prepareAhead: boolean;
  backgroundAllowed: boolean;
}

/** What each kind of action (tutor reply, grading, second opinion, …) costs with the configured models. */
export const getActionEstimates = () =>
  call<{ actions: import("../CostEstimate.tsx").ActionEstimates | null }>("/api/usage/actions").then((r) => r.actions);
export const getEstimate = (slug: string) => call<GoalEstimate>(`/api/goals/${encodeURIComponent(slug)}/estimate`);
export const previewEstimate = (roles: Partial<Record<Role, string | null>>) => call<{ plan: Estimate; session: Estimate }>("/api/usage/estimate", { roles });
/** What the test message costs on a model being connected (it may not be saved yet). */
export const testEstimate = (provider: string, model: string) => call<{ estimate: Estimate | null }>("/api/usage/test-estimate", { provider, model });
export const getBudget = () => call<BudgetStatus>("/api/usage/budget");
export const saveUsageSettings = (s: { monthlyBudgetUsd?: number | null; prepareAhead?: boolean }) => send<BudgetStatus>("PUT", "/api/usage/settings", s);

/** "$0.03–0.09", "$4–7", or one figure when both ends round the same. */
export function formatUsdRange([lo, hi]: [number, number]): string {
  const a = formatUsd(lo);
  const b = formatUsd(hi);
  if (a === b) return a;
  return `${a}–${b.replace("$", "")}`;
}

/** "$0.04", "$0.004", "$12.30". Exact zero (local models) shows as "$0"; cheap models cost fractions of a cent. */
export function formatUsd(n: number): string {
  if (n === 0) return "$0";
  if (n < 0.0001) return "<$0.0001";
  if (n < 0.01) return `$${Number(n.toPrecision(1))}`;
  return `$${n < 100 ? n.toFixed(2) : n.toFixed(0)}`;
}

/** "850", "12.4k", "2.4M" tokens. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`;
}
