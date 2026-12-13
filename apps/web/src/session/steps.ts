import type { DueCard, PracticeItem, PrepareProgress, SessionStep, SessionView } from "../api.ts";

export const STEP_ORDER: SessionStep[] = ["warmup", "learn", "check", "practice", "wrapup"];
export const laterStep = (a: SessionStep | null | undefined, b: SessionStep) => (a && STEP_ORDER.indexOf(a) > STEP_ORDER.indexOf(b) ? a : b);
/** A misunderstanding is recorded as the tutor noted it ("thinks a fragment is…"): on the page it is named as what it is. */
export const mixUp = (noted: string) => noted.replace(/^(thinks|believes)( that)? (?!of )/i, "the idea that ");

export const STEP_LABEL: Record<SessionStep, string> = { warmup: "Warm-up", learn: "Explanation", check: "Check", practice: "Practice", wrapup: "Wrap-up" };

export function prepText(p: PrepareProgress | null): string {
  if (!p || p.stage === "planning") return "Choosing what to cover…";
  if (p.stage === "lesson") return "Writing the explanation…";
  if (p.stage === "practice") return `Making practice problems${p.detail ? ` (${p.detail})` : ""}…`;
  return "Ready.";
}

/** A session the page can show: under way, or ready and not out of date. */
export const usable = (s: SessionView | null) => !!s && (s.status === "active" || (s.status === "ready" && s.fresh));

/** The steps this lesson has, in order. */
export function lessonSteps(dueCards: DueCard[], session: SessionView | null, items: PracticeItem[], step: SessionStep | null): SessionStep[] {
  return [
    ...(dueCards.length ? (["warmup"] as const) : []),
    ...(session?.lesson ? (["learn"] as const) : []),
    ...(session?.lesson?.checkQuestions.length ? (["check"] as const) : []),
    ...(items.length || session?.practicePending || step === "practice" ? (["practice"] as const) : []),
    "wrapup",
  ];
}

/** Has every one of the lesson's own check questions been answered? Extra ones, asked for while checking, don't count. */
export function checksAnswered(session: SessionView | null): boolean {
  const questions = session?.lesson?.checkQuestions ?? [];
  const answered = new Set(session?.progress.checks.map((c) => c.index));
  return questions.every((q, i) => q.extra || answered.has(i));
}

/** Have the practice problems been made, and has every one been tried? */
export function practiceTried(session: SessionView | null, items: PracticeItem[], reviewItems: PracticeItem[]): boolean {
  if (session?.practicePending || items.length === 0) return false;
  return [...items, ...reviewItems].every((item) => item.firstScore !== null);
}

/** A math or science lesson (not for the youngest, who give a number or a word): answers are written with the formula editor and symbols. */
export function writesFormulas(session: SessionView): boolean {
  return ["math", "science"].includes(session.blueprint.focus?.pack ?? "") && session.band !== "k2";
}
