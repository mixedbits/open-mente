import type { ExamReady, StandingExamView, StandingGap, StandingSubfield } from "./api.ts";

type LatestExam = Omit<StandingExamView, "items">;

/** The highest level reached, by position on its ladder; -1 before the first. */
export function reached(s: StandingSubfield): number {
  if (!s.standing) return -1;
  return Math.max(s.standing.held, s.standing.examined ?? -1);
}

/** "Middle school", or "Starting out" before the first level. */
export function levelName(s: StandingSubfield): string {
  return s.rungs?.find((r) => r.rung === reached(s))?.name ?? "Starting out";
}

/** Whether a standing exam confirmed the level shown. */
export function isConfirmed(s: StandingSubfield): boolean {
  const examined = s.standing?.examined ?? null;
  return examined !== null && examined === reached(s);
}

/** How far the next level is: the share done of the topics it takes, and what is left in words. */
export interface Progress {
  share: number;
  text: string;
}

/** The share of a level's topics it takes to reach it. */
const NEEDED = 0.8;

export function progressOf(s: StandingSubfield): Progress | null {
  const next = s.standing?.next;
  if (!next) return null;
  const level = s.rungs?.find((r) => r.rung === next.rung);
  if (!level) return null;
  // What is left can include topics of a level before it that have slipped.
  const done = Math.min(level.masteredCount, Math.ceil(NEEDED * level.entries.length - 1e-9));
  const all = done + next.entriesLeft;
  const topics = next.entriesLeft === 1 ? "topic" : "topics";
  return { share: all > 0 ? done / all : 1, text: `${next.entriesLeft} ${topics} to ${next.name}` };
}

/** The one thing a row offers to do next; null when there is only studying to go on with. */
export type RowAction = { kind: "continue-exam"; exam: LatestExam } | { kind: "exam"; ready: Extract<ExamReady, { rung: number }> } | { kind: "plan"; gap: StandingGap };

/** An exam under way, then one that can be taken, then a goal for topics no goal covers yet. */
export function nextAction(ready: ExamReady | undefined, latest: LatestExam | undefined, gap: StandingGap | undefined): RowAction | null {
  if (latest?.status === "open" || latest?.status === "grading") return { kind: "continue-exam", exam: latest };
  if (ready && ready.rung !== null) return { kind: "exam", ready };
  if (gap?.entries.some((e) => !e.inGoals)) return { kind: "plan", gap };
  return null;
}

/** The furthest along first: by level, then by how near the next one is, then by name. */
export function byProgress(a: StandingSubfield, b: StandingSubfield): number {
  return reached(b) - reached(a) || (progressOf(b)?.share ?? 0) - (progressOf(a)?.share ?? 0) || a.name.localeCompare(b.name);
}
