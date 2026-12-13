import type { PracticeItem, SessionView } from "../api.ts";

// An answer was graded from the phone, and the lesson was read again. Only the saved results change: each check
// question takes its own new one (see CheckQuestion), and the problems their new attempts. Nothing being written
// here is touched, and the step stays.

/** The session on the page, with the check results as they were just read. */
export function withFreshChecks(now: SessionView | null, fresh: SessionView): SessionView | null {
  if (!now || now.id !== fresh.id) return now;
  // (A multiple-choice question's key comes with the lesson once it is answered: the questions are taken too.)
  let lesson = now.lesson;
  if (now.lesson && fresh.lesson && fresh.lesson.checkQuestions.length === now.lesson.checkQuestions.length) {
    lesson = { ...now.lesson, checkQuestions: fresh.lesson.checkQuestions };
  }
  return { ...now, progress: { ...now.progress, checks: fresh.progress.checks }, lesson };
}

/** The problems as they were just read, if they are the ones on the page; otherwise the ones on the page. */
export function freshProblems(now: PracticeItem[], fresh: PracticeItem[] | undefined): PracticeItem[] {
  if (!fresh) return now;
  if (now.length && fresh.length && now[0]!.id === fresh[0]!.id) return fresh;
  return now;
}
