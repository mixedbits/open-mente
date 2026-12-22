import { z } from "zod";
import { sameText } from "../session/lesson-change.ts";
import { keepVersion, lessonVersions, versionText, withGradingFrozen, withText } from "../session/lesson-versions.ts";
import type { SessionRow, Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { assetsOf, checksOf, type LessonContext } from "./session-context.ts";
import { sessionView, shownLesson } from "./session-view.ts";

/**
 * A lesson's versions (LC1, D141): one can be read, and any can be brought back. Bringing one back keeps a new version,
 * so it can be undone in turn and nothing is lost. The check questions are the lesson's own in every version.
 */

const RestoreSchema = z.strictObject({
  n: z.number().int().min(1),
  /** The latest version the page knew of: when another has been kept since, nothing is restored. */
  latest: z.number().int().min(1),
  /** Undo of the latest change: the version before it brought back. */
  undo: z.boolean().optional(),
});

/** GET /api/sessions/:id/versions/:n — one version of the lesson, with the lesson's check questions as they are shown now. */
export function readVersion(store: Store, s: SessionRow, n: number): unknown {
  const now = assetsOf(s).lesson;
  const text = versionText(store.db, s.id, n);
  if (!now || !text) throw new HttpError(404, "not_found", "There is no such version of this lesson.");
  return { n, lesson: shownLesson(withText(now, text), checksOf(s)) };
}

/** What a restored version is called in the list. */
function restoreSummary(n: number, undo: boolean | undefined, undone: string | undefined): string {
  if (undo && undone) return `Undid: ${undone}`.slice(0, 120);
  return `Restored version ${n}`;
}

/** POST /restore — bring a version of the lesson back, as a new version. */
export async function restoreVersion(ctx: LessonContext): Promise<void> {
  const { store } = ctx;
  const body = RestoreSchema.parse(await readJsonBody(ctx.req));
  const restored = store.db.tx(() => {
    const s = store.session(ctx.session.id);
    const now = assetsOf(s);
    const versions = lessonVersions(store.db, s.id);
    const last = versions.at(-1);
    if (!last || last.n !== body.latest) throw new HttpError(409, "conflict", "The lesson changed meanwhile. Look at its versions again.");
    // Undo brings back the version just before the latest, and is named for what it undoes.
    if (body.undo && body.n !== last.n - 1) throw new HttpError(409, "conflict", "Undo brings back the version just before the latest.");
    // The versions are of the lesson written in its place (GU4): its reading has none.
    if (now.lesson?.guided) throw new HttpError(409, "conflict", "This lesson is guided by its reading: go to the lesson written for you to bring a version of it back.");
    const text = versionText(store.db, s.id, body.n);
    if (!text || !now.lesson) throw new HttpError(404, "not_found", "There is no such version of this lesson.");
    if (sameText(text, now.lesson)) throw new HttpError(409, "conflict", "The lesson already reads as that version.");
    // What grading reads stays as built (LC1): a version brings back text only.
    const lesson = withText(withGradingFrozen(store.db, s.id, now.lesson), text);
    store.updateSession(s.id, { assets: { ...now, lesson } });
    const summary = restoreSummary(body.n, body.undo, last.summary);
    return keepVersion(store.db, s.id, now.lesson, lesson, { kind: "restore", summary, fromN: body.n }, new Date().toISOString());
  });
  store.addJournal(ctx.goal.id, "session", `"${ctx.assets.lesson?.title ?? "A lesson"}": ${restored.summary.toLowerCase()}.`);
  sendJson(ctx.res, 200, { version: restored, session: sessionView(store, store.session(ctx.session.id), true) });
}
