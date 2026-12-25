import type { NextStep } from "../api.ts";

/** The mark a score and the later answers are held to (D126). */
const MARK = 0.8;

const percent = (x: number): string => `${Math.round(x * 100)}%`;

/** A day with its weekday: "Thursday 17 Dec". */
export const dayWithWeekday = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });

/** What a concept that isn't proficient yet still needs. */
function toProficient(step: Extract<NextStep, { to: "proficient" }>): string {
  const score = `Your score is ${percent(step.estimate)}`;
  const check = step.openCheck?.passable ? `this lesson's check (${step.openCheck.answered} of ${step.openCheck.total} answered)` : null;
  if (step.estimate < MARK) {
    if (check) return `${score} (80% for proficient): finish ${check}, answering well`;
    return `${score} (80% for proficient): answer well in a lesson's check or in practice`;
  }
  if (check) return `${score}: finish ${check} at 80% or more`;
  // Enough work behind it: its level is worked out again with the next answer.
  if (step.enoughEvidence) return `${score}: one more good answer makes it proficient`;
  return `${score} on little graded work: finish a lesson's check at 80% or more, or keep practicing`;
}

/**
 * What a proficient concept still needs to be mastered: practice since, then two good answers from a later day, and its
 * score at 80% (D164). With the score under the mark, that comes first: every answer counts, so it takes a run of good ones.
 */
function toMastered(step: Extract<NextStep, { to: "mastered" }>, now: Date): string | null {
  if (step.estimate !== undefined && step.estimate !== null && Math.round(step.estimate * 100) < MARK * 100) {
    const score = `Your score is ${percent(step.estimate)}: Mastered needs 80%`;
    return step.practised ? `${score}. Keep answering well to bring it up` : `${score}. Practice it, answering well, to bring it up`;
  }
  const waiting = new Date(step.recallFrom).getTime() > now.getTime();
  const onOrAfter = `on or after ${dayWithWeekday(step.recallFrom)}`;
  if (!step.practised) {
    if (waiting) return `To master it: practice it, then two good answers ${onOrAfter}`;
    return "To master it: practice it; two good answers in a row (80% on average) make it mastered";
  }
  if (waiting) return `Practiced: now two good answers ${onOrAfter}`;
  if (step.laterAnswers === 0) return "Practiced: now two good answers (80% on average)";
  if (step.laterAnswers === 1 && (step.laterAverage ?? 0) >= MARK) return "Practiced: one more good answer makes it mastered";
  if (step.laterAnswers === 1) return "Practiced: now two good answers in a row (80% on average)";
  if ((step.laterAverage ?? 0) < MARK) return `Practiced: your latest two answers average ${percent(step.laterAverage ?? 0)}; two good ones in a row make it mastered`;
  // Practiced, and the latest two hold up: it is mastered once its level is worked out again.
  return null;
}

/**
 * What is left to a concept's next level, said for it and with dates (GI2): "Your score is 71%: finish this lesson's
 * check (2 of 3 answered) at 80% or more"; "Practiced: now two good answers on or after Thursday 17 Dec". Null when
 * nothing is left (mastered) or there is nothing to say.
 */
export function nextStepText(step: NextStep | null | undefined, now: Date = new Date()): string | null {
  if (!step || step.to === null) return null;
  if (step.to === "proficient") return toProficient(step);
  return toMastered(step, now);
}

/** On a concept's own page: what is left to its next level, or since when it is mastered. */
export function pageNextStep(step: NextStep | null | undefined, now: Date = new Date()): string | null {
  if (step?.to === null) return `Mastered since ${dayWithWeekday(step.since)}: it stays mastered unless two answers in a row fall short while your score is under 60%`;
  return nextStepText(step, now);
}
