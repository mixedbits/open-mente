import type { Method } from "./levels.ts";
import type { FallbackReason, SolveEvent } from "./solver-play.ts";

export interface StreetSolveStats {
  chart: number;
  solver: number;
  estimate: number;
  reasons: Partial<Record<FallbackReason, number>>;
}
export interface SolveStats {
  version: 1;
  streets: StreetSolveStats[];
}

const STREETS = 4;
const REASONS: readonly FallbackReason[] = ["no_solver", "unsupported", "timeout", "low_quality", "rejected", "calm", "budget"];
const STREET_NAMES = ["Preflop", "Flop", "Turn", "River"] as const;
const REASON_NAMES: Record<FallbackReason, string> = {
  no_solver: "no native solver",
  unsupported: "unsupported spot",
  timeout: "timeout",
  low_quality: "low quality",
  rejected: "rejected mix",
  calm: "lesson continuation",
  budget: "out of time",
};

const count = (value: unknown): number => (Number.isInteger(value) && Number(value) >= 0 ? Number(value) : 0);
const blankStreet = (): StreetSolveStats => ({ chart: 0, solver: 0, estimate: 0, reasons: {} });

function readStreet(value: unknown): StreetSolveStats {
  const raw = (value ?? {}) as Partial<StreetSolveStats>;
  const reasons: Partial<Record<FallbackReason, number>> = {};
  for (const reason of REASONS) {
    const n = count((raw.reasons as Partial<Record<FallbackReason, number>> | undefined)?.[reason]);
    if (n) reasons[reason] = n;
  }
  return { chart: count(raw.chart), solver: count(raw.solver), estimate: count(raw.estimate), reasons };
}

/** A stored aggregate, or null when it isn't a stats record this version understands. */
export function readSolveStats(value: unknown): SolveStats | null {
  const raw = value as Partial<SolveStats> | null | undefined;
  if (raw?.version !== 1 || !Array.isArray(raw.streets) || raw.streets.length !== STREETS) return null;
  return { version: 1, streets: raw.streets.map(readStreet) };
}

export const emptySolveStats = (): SolveStats => ({ version: 1, streets: Array.from({ length: STREETS }, blankStreet) });

/** Fold one reply's opponent decisions into the aggregate, by street and reason. */
export function addSolveEvents(current: SolveStats, events: readonly SolveEvent[]): SolveStats {
  const next = readSolveStats(current) ?? emptySolveStats();
  for (const event of events) {
    if (!Number.isInteger(event.street) || event.street < 0 || event.street >= STREETS) continue;
    const street = next.streets[event.street]!;
    street[event.method] += 1;
    if (event.method === "estimate" && event.reason) street.reasons[event.reason] = (street.reasons[event.reason] ?? 0) + 1;
  }
  return next;
}

const reasonText = (reasons: Partial<Record<FallbackReason, number>>) =>
  REASONS.filter((reason) => reasons[reason]).map((reason) => `${REASON_NAMES[reason]} ${reasons[reason]}`).join(", ");

export function solveTotal(stats: SolveStats): { chart: number; solver: number; estimate: number } {
  const total = { chart: 0, solver: 0, estimate: 0 };
  for (const street of stats.streets) for (const method of ["chart", "solver", "estimate"] as const) total[method] += street[method];
  return total;
}

/** A short line for the opponent panel; null until something was recorded. */
export function solveSummary(stats: SolveStats): { text: string; detail: string } | null {
  const total = solveTotal(stats);
  const parts: string[] = [];
  if (total.solver) parts.push(`${total.solver} local`);
  if (total.chart) parts.push(`${total.chart} chart`);
  if (total.estimate) {
    const reasons: Partial<Record<FallbackReason, number>> = {};
    for (const street of stats.streets) for (const reason of REASONS) {
      const n = street.reasons[reason] ?? 0;
      if (n) reasons[reason] = (reasons[reason] ?? 0) + n;
    }
    const why = reasonText(reasons);
    parts.push(`${total.estimate} fallback${why ? ` (${why})` : ""}`);
  }
  if (!parts.length) return null;
  const detail = stats.streets
    .map((street, i) => {
      const counts = [street.solver ? `${street.solver} local` : "", street.chart ? `${street.chart} chart` : "", street.estimate ? `${street.estimate} fallback${street.reasons && Object.keys(street.reasons).length ? ` (${reasonText(street.reasons)})` : ""}` : ""].filter(Boolean);
      return counts.length ? `${STREET_NAMES[i]}: ${counts.join(", ")}` : "";
    })
    .filter(Boolean)
    .join("; ");
  return { text: `GTO solve history: ${parts.join(", ")}.`, detail };
}

interface Records {
  record(id: string, data: unknown): void;
  records(): Promise<{ id: string; at: string; data: unknown }[]>;
}

/** The plugin's own aggregate of opponent solves in real use, kept in one app record. */
export function solveStats(app: Records) {
  const ID = "solve-stats";
  let last: Promise<unknown> = Promise.resolve();
  const change = <T>(act: () => Promise<T>): Promise<T> => {
    const done = last.then(act, act);
    last = done.catch(() => {});
    return done;
  };
  const read = async (): Promise<SolveStats> => {
    const found = (await app.records()).find((each) => each.id === ID);
    return readSolveStats(found?.data) ?? emptySolveStats();
  };
  return {
    load: () => change(read),
    add: (events: readonly SolveEvent[]) =>
      change(async () => {
        const next = addSolveEvents(await read(), events);
        app.record(ID, next);
        return next;
      }),
  };
}
