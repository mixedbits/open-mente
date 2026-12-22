import { z } from "zod";
import { judgeReport, MAX_REPORTS, REPORT_CHARS, REPORT_QUOTE_CHARS } from "../session/correct.ts";
import type { VerifiedLesson } from "../session/lesson.ts";
import { keepVersion, lessonVersions } from "../session/lesson-versions.ts";
import type { SessionRow } from "../state/store.ts";
import { withUsage } from "../usage/scope.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { checkOpen } from "./practice-ask.ts";
import { assetsOf, graderError, toHttp, type LessonContext } from "./session-context.ts";
import { sessionView } from "./session-view.ts";

/** A problem reported in the lesson (L2): what was selected, and what the learner says is wrong with it. */
const ReportSchema = z.strictObject({ quote: z.string().trim().min(3).max(REPORT_QUOTE_CHARS), problem: z.string().trim().min(5, "Say what is wrong in a few words.").max(REPORT_CHARS) });

type JudgedReport = Awaited<ReturnType<typeof judgeReport>>["report"];

/** The lesson without its check questions, as text to compare: questions added meanwhile (more-checks) don't change the explanation. */
function sansChecks(lesson: VerifiedLesson | null | undefined): string {
  return JSON.stringify(lesson ? { ...lesson, checkQuestions: [] } : lesson);
}

/** The journal's line about a report: what was corrected, or why nothing was. */
function journalLine(lessonTitle: string, problem: string, report: JudgedReport): string {
  const said = problem.slice(0, 120);
  const changes = report.edits.length;
  if (changes) {
    return `The explanation in "${lessonTitle}" was corrected after a report ("${said}"): ${changes} change${changes === 1 ? "" : "s"}.`;
  }
  let outcome = "the tutor found the explanation right as written";
  if (report.verdict === "right") outcome = "the tutor agreed but couldn't place a correction";
  return `A problem was reported in the explanation in "${lessonTitle}" ("${said}"); ${outcome}.`;
}

/**
 * POST /report — the learner selected part of the lesson and says something is wrong with it (L2).
 * The tutor judges the report; the lesson is changed only if it is right, by replacements code places.
 */
export async function reportProblem(ctx: LessonContext): Promise<void> {
  const { store, goal, assets } = ctx;
  const body = ReportSchema.parse(await readJsonBody(ctx.req));
  const lesson = assets.lesson;
  if (!lesson) throw new HttpError(404, "not_found", "This lesson has no explanation to correct.");
  // A finished lesson (LS3) is open outside it: while a check of the goal is open, a report on it waits, since its
  // judge writes to the learner and into the lesson and could answer the check's questions.
  if (ctx.session.status === "done" && checkOpen(store, goal)) throw new HttpError(409, "exam_open", "A check of this goal is open: report this once it is finished.");
  if ((assets.reports ?? []).length >= MAX_REPORTS) throw new HttpError(409, "conflict", "This explanation has taken all the reports it can. Prepare the lesson again for a fresh one.");
  const judged = await withUsage({ goalId: goal.id, sessionId: ctx.session.id }, () => judgeReport(ctx.llm, goal, lesson, body)).catch(graderError);
  // The lesson as it is now: a report answered meanwhile may have changed it (or the session is gone). Read, checked
  // and saved, with its version, in one transaction.
  const s = store.db.tx(() => {
    let row: SessionRow;
    try {
      row = store.session(ctx.session.id);
    } catch (err) {
      toHttp(err);
    }
    const now = assetsOf(row);
    if (!now.lesson || sansChecks(now.lesson) !== sansChecks(lesson)) throw new HttpError(409, "conflict", "The explanation changed while this was being checked. Report it again if it is still wrong.");
    // Check questions added meanwhile are kept.
    const corrected = { ...judged.lesson, checkQuestions: now.lesson.checkQuestions };
    row = store.updateSession(row.id, { assets: { ...now, lesson: corrected, reports: [...(now.reports ?? []), judged.report] } });
    // A lesson with versions (LC1) keeps the corrected one as a version too, so its list stays whole.
    // (Not a guided one: the versions are of the lesson written in its place, GU4.)
    if (!now.lesson.guided && judged.report.edits.length && lessonVersions(store.db, row.id).length) {
      keepVersion(store.db, row.id, now.lesson, corrected, { kind: "report", summary: "Corrected after a report" }, new Date().toISOString());
    }
    return row;
  });
  store.addJournal(goal.id, "session", journalLine(lesson.title, body.problem, judged.report));
  await writeGoalWorkspace(store, ctx.home, goal.id);
  sendJson(ctx.res, 200, { report: judged.report, session: sessionView(store, s, true) });
}
