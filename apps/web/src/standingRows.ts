import type { ExamReady, SetUpState, StandingExamView, StandingGap, StandingSubfield } from "./api.ts";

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

/** Where a subject's setting up stands; null when it is set up and nothing is being done to it. */
export type SetUpStatus = { kind: "needed" } | { kind: "waiting" } | { kind: "now"; text: string } | { kind: "failed"; message: string };

const STEP_TEXT = { placing: "Placing your concepts in subjects", writing: "Writing its topics", matching: "Matching your concepts to its topics" };

/** What a run is doing, in words. */
export function stepText(now: NonNullable<SetUpState["now"]>): string {
  return STEP_TEXT[now.step];
}

export function setUpStatus(id: string, toSetUp: readonly string[], prepare: SetUpState): SetUpStatus | null {
  if (prepare.now?.subfieldId === id) return { kind: "now", text: stepText(prepare.now) };
  if (prepare.waiting.includes(id)) return { kind: "waiting" };
  if (!toSetUp.includes(id)) return null;
  const failed = prepare.failed[id];
  return failed ? { kind: "failed", message: failed } : { kind: "needed" };
}

/** Whether there is a button to press for it: not while it is being done, or waits. */
export const canSetUp = (setUp: SetUpStatus | null): boolean => setUp?.kind === "needed" || setUp?.kind === "failed";

/** The one thing a row offers to do next; null when there is only studying to go on with. */
export type RowAction = { kind: "continue-exam"; exam: LatestExam } | { kind: "set-up"; again: boolean } | { kind: "exam"; ready: Extract<ExamReady, { rung: number }> } | { kind: "plan"; gap: StandingGap };

/** An exam under way, then one that can be taken, then setting the subject up, then a goal for topics no goal covers yet. */
export function nextAction(ready: ExamReady | undefined, latest: LatestExam | undefined, gap: StandingGap | undefined, setUp: SetUpStatus | null = null): RowAction | null {
  if (latest?.status === "open" || latest?.status === "grading") return { kind: "continue-exam", exam: latest };
  if (ready && ready.rung !== null) return { kind: "exam", ready };
  if (canSetUp(setUp)) return { kind: "set-up", again: setUp?.kind === "failed" };
  if (setUp) return null;
  if (gap?.entries.some((e) => !e.inGoals)) return { kind: "plan", gap };
  return null;
}

/** The furthest along first: by level, then by how near the next one is, then by name. */
export function byProgress(a: StandingSubfield, b: StandingSubfield): number {
  return reached(b) - reached(a) || (progressOf(b)?.share ?? 0) - (progressOf(a)?.share ?? 0) || a.name.localeCompare(b.name);
}
