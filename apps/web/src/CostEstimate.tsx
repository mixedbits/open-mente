import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { Estimate, GoalEstimate } from "./api.ts";
import { formatTokens, formatUsdRange } from "./api.ts";

/** "~20k–60k tokens" or "~20k tokens". */
export function tokenRange([lo, hi]: [number, number]): string {
  const a = formatTokens(lo);
  const b = formatTokens(hi);
  return a === b ? `~${a} tokens` : `~${a}–${b} tokens`;
}

/** The estimate has a price to show (priced models; not models on this computer, which cost nothing). */
const priced = (e: Estimate): e is Estimate & { costUsd: [number, number] } => !!e.costUsd && e.costUsd[1] > 0;

/** Each role as the price names it: the names Settings → Models gives them (a role does several jobs: the grader also checks). */
const WORK = { planner: "the planner", tutor: "the tutor", drill: "drills", grader: "the grader" } as const;
const list = (items: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(items);

/**
 * Where a paid model does part of the work beside one that costs nothing (a model on this computer with, say,
 * the grading on a paid one): the paid models and what they do, so the price doesn't read as the free model's.
 */
function paidPart(e: Estimate): { work: string; refs: string[] } | null {
  const roles = (Object.keys(WORK) as (keyof typeof WORK)[]).filter((r) => e.models[r]);
  const paid = roles.filter((r) => !e.free.includes(e.models[r]!));
  if (!paid.length || paid.length === roles.length) return null;
  return { work: list(paid.map((r) => WORK[r])), refs: [...new Set(paid.map((r) => e.models[r]!))] };
}

/** Is the estimate for a paid model whose price isn't known (not a model on this computer, which costs nothing)? */
function hasNoPrice(e: Estimate): boolean {
  return !e.costUsd && e.unpriced.length > 0;
}

/** The estimate in tokens: "~20k–60k tokens a lesson". */
function tokensText(e: Estimate, per = ""): string {
  const each = per ? ` ${per}` : "";
  return `${tokenRange(e.tokens)}${each}`;
}

/**
 * The short estimate shown next to an action (D21: inline but small), for the models that would do it:
 * the cost when there is one ("≈ $0.03–0.09", tokens in the tooltip); otherwise tokens ("~20k–60k tokens"): for
 * models on this computer, which cost nothing, and for a paid model whose price isn't set ("No price set" on hover).
 */
export function costText(e: Estimate, per = ""): string {
  const each = per ? ` ${per}` : "";
  if (priced(e)) {
    const part = paidPart(e);
    return `≈ ${formatUsdRange(e.costUsd)}${each}${part ? ` for ${part.work}` : ""}`;
  }
  return tokensText(e, per);
}

/** Which models an estimate has no price for, as a note; null when every model has one (or costs nothing). */
export function noPriceNote(e: Estimate): string | null {
  if (!hasNoPrice(e)) return null;
  return `No price is set for ${list(e.unpriced)}. Set one in Settings, under Usage & cost, to see what things cost.`;
}

/** The tooltip: tokens when the text shows a cost, and which models the estimate is for. */
export function modelsText(e: Estimate): string {
  const refs = [...new Set(Object.values(e.models).filter(Boolean))];
  const models = refs.length ? `with ${refs.join(", ")}` : "";
  const part = priced(e) ? paidPart(e) : null;
  if (part) return `${tokenRange(e.tokens)} ${models}. The price is for ${part.work} (${list(part.refs)}); ${list(e.free)} cost${e.free.length === 1 ? "s" : ""} nothing.`;
  if (priced(e)) return `${tokenRange(e.tokens)} ${models}`.trim();
  // A paid model with no price: the tokens are shown; the hover says why there is no cost, and where to set one.
  if (hasNoPrice(e)) return `No price set for ${list(e.unpriced)}. Set one in Settings, under Usage & cost.`;
  return models ? `W${models.slice(1)}` : "";
}

/** An estimate as a small inline note with its tooltip. */
export function CostHint({ estimate, per }: { estimate: Estimate; per?: string }) {
  return <span className="hint" title={modelsText(estimate) || "With your models"}>{costText(estimate, per)}</span>;
}

/** A goal's estimates; reloads when `version` changes (e.g. after a plan is built). */
export function useGoalEstimate(slug: string, version: unknown): GoalEstimate | null {
  const [estimate, setEstimate] = useState<GoalEstimate | null>(null);
  useEffect(() => {
    let live = true;
    api
      .getEstimate(slug)
      .then((e) => live && setEstimate(e))
      .catch(() => live && setEstimate(null));
    return () => {
      live = false;
    };
  }, [slug, version]);
  return estimate;
}

/** "Completing this plan: about 30–40 sessions, ≈ $4–7 with your models." (tokens on hover; tokens shown without a price) */
export function RoadmapCost({ estimate, remaining }: { estimate: GoalEstimate | null; remaining?: boolean }) {
  const r = estimate?.roadmap;
  if (!r || r.sessions[1] === 0) return null;
  const sessions = r.sessions[0] === r.sessions[1] ? `${r.sessions[0]}` : `${r.sessions[0]}–${r.sessions[1]}`;
  return (
    <p className="hint roadmap-cost">
      {remaining ? "Finishing this plan" : "Completing this plan"}: about {sessions} lessons,{" "}
      {priced(r) ? (
        <strong title={modelsText(r)}>≈ {formatUsdRange(r.costUsd)} {paidPart(r) ? `for ${paidPart(r)!.work}` : "with your models"}</strong>
      ) : (
        <span title={modelsText(r)}>{tokenRange(r.tokens)}{r.costUsd ? "" : ` (no price for ${r.unpriced.join(", ")})`}</span>
      )}
      .
      {!r.calibrated && " A rough first estimate; it sharpens as you study."}
    </p>
  );
}

/** What finishing the roadmap would cost, in a few words ("≈ $53–122 to finish"), for a one-line summary. */
export function roadmapCostShort(estimate: GoalEstimate | null): string | null {
  const r = estimate?.roadmap;
  if (!r || r.sessions[1] === 0) return null;
  const part = priced(r) ? paidPart(r) : null;
  return `${priced(r) ? `≈ ${formatUsdRange(r.costUsd)}` : tokenRange(r.tokens)} to finish${part ? ` (${part.work})` : ""}`;
}

export type ActionEstimates = Record<"tutor" | "tutorMore" | "lessonTutor" | "lessonTutorMore" | "homeworkTutor" | "homeworkTutorMore" | "advisor" | "report" | "handwriting" | "assignmentPage" | "gradePhoto" | "moreChecks" | "practice" | "grade" | "appeal" | "teach" | "teachAnswer" | "simplify" | "reexplain" | "finish" | "lower" | "sorting" | "session" | "plan", Estimate>;

let actionsCache: { at: number; promise: Promise<ActionEstimates | null> } | null = null;

/** The estimates on the page, each asked to be worked out again when the models change. */
const whenModelsChange = new Set<() => void>();

/**
 * Counts the changes to the models made while the page is open (the Model page, or a picker where the job runs,
 * MI1–MI3): an estimate the page was given with its view is asked for again when it changes.
 */
export function useModelsChanged(): number {
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    const changed = () => setChanges((n) => n + 1);
    whenModelsChange.add(changed);
    return () => void whenModelsChange.delete(changed);
  }, []);
  return changes;
}

/**
 * What each kind of action costs with the configured models (GET /api/usage/actions), shared by
 * every button on the page and refreshed after a minute. Null while loading or without a model.
 */
/** `version`: worked out again when it changes (the page changed a model, MI1). */
export function useActionEstimates(version: unknown = null): ActionEstimates | null {
  const [actions, setActions] = useState<ActionEstimates | null>(null);
  // A model changed anywhere: worked out again here too.
  const changes = useModelsChanged();
  useEffect(() => {
    let live = true;
    if (!actionsCache || Date.now() - actionsCache.at > 60_000) {
      const promise = api.getActionEstimates().catch(() => null);
      actionsCache = { at: Date.now(), promise };
      // Nothing known (no model yet, or too slow to work out): ask again next time rather than for a minute.
      void promise.then((a) => {
        if (!a && actionsCache?.promise === promise) actionsCache = null;
      });
    }
    void actionsCache.promise.then((a) => live && setActions(a));
    return () => {
      live = false;
    };
  }, [version, changes]);
  return actions;
}

/** After the models change, estimates are worked out again. */
export function invalidateActionEstimates(): void {
  actionsCache = null;
  for (const changed of whenModelsChange) changed();
}

/** The most something costs, in a few words: "up to $0.12", or in tokens without a price. */
export function upTo(e: Estimate): string {
  if (priced(e)) return `up to ${api.formatUsd(e.costUsd[1])}`;
  return `up to ${formatTokens(e.tokens[1])} tokens`;
}

/** After a tutor's usual cost (FX7): that a drawing, or `what`, costs more, and how much on hover. */
export function MoreWith({ most, what = "a drawing" }: { most: Estimate | null | undefined; what?: string }) {
  if (!most) return null;
  return <span className="hint" title={`A reply with ${what} costs ${upTo(most)}`}>, more with {what}</span>;
}

/** The estimate for one action, or nothing while it's unknown. */
export function ActionCost({ estimate, per }: { estimate: Estimate | null | undefined; per?: string }) {
  return estimate ? <CostHint estimate={estimate} {...(per ? { per } : {})} /> : null;
}
