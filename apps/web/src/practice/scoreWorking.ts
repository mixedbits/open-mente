import type { CountedAnswer, ScoreWorking } from "../api.ts";

/** A day, short: "14 Dec". */
export const shortDay = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

const percent = (x: number): string => `${Math.round(x * 100)}%`;

/** What an answer was, in a few words. */
export function answerLabel(a: Pick<CountedAnswer, "kind" | "artifactRef" | "note">): string {
  if (a.artifactRef?.startsWith("check:")) return "Lesson check";
  if (a.artifactRef?.startsWith("teach:")) return "Teach-back";
  if (a.kind === "review") return "Flashcard, rated by you";
  if (a.kind === "revealed") return "Answer revealed";
  if (a.kind === "assessment") return "Checkpoint";
  if (a.kind === "standing_exam") return "Standing exam";
  if (a.note === "re-explained from memory") return "Explained from memory";
  if (a.note === "marked by hand") return "Worksheet, marked by hand";
  if (a.artifactRef?.startsWith("item:")) return "Practice";
  return "Answer";
}

/** What a share of the score reads as: "counts 24%", or "counts little" under half a percent. */
export function shareText(share: number): string {
  // A self-rated flashcard once there are graded answers (D164).
  if (share === 0) return "doesn't count";
  if (share < 0.005) return "counts little";
  return `counts ${percent(share)}`;
}

/** The answer that moved the score last, and from what to what: "Last moved on 14 Dec (Lesson check): 64% → 71%." */
export function lastMoveText(w: ScoreWorking): string | null {
  const move = w.lastMove;
  if (!move) return null;
  if (move.before === null) return `Your first answer, on ${shortDay(move.ts)}, set it at ${percent(move.after)}.`;
  const at = w.answers.filter((a) => a.ts === move.ts);
  let what = "";
  if (at.length === 1) what = ` (${answerLabel(at[0]!)})`;
  if (at.length > 1) what = ` (${at.length} answers given together)`;
  return `Last moved on ${shortDay(move.ts)}${what}: ${percent(move.before)} → ${percent(move.after)}.`;
}

/** The older answers beyond those listed, in a line: "12 older answers: together they count 3%". */
export function restText(rest: ScoreWorking["rest"]): string | null {
  if (rest.count === 0) return null;
  const answers = `${rest.count} older answer${rest.count === 1 ? "" : "s"}`;
  return `${answers}: together ${rest.count === 1 ? "it counts" : "they count"} ${rest.share < 0.005 ? "little" : percent(rest.share)}.`;
}
