import { z } from "zod";
import { loadConfig } from "../config.ts";
import { sourcesFor } from "../library/library.ts";
import type { Blueprint } from "../session/blueprint.ts";
import { guidedLessonEstimate, lessonModeFor, setLessonMode, writtenLessonEstimate, type LessonMode } from "../session/guided.ts";
import { canSwitchLesson, guidedScans, lessonOptions, type SessionAssets } from "../session/prepare.ts";
import { StateError, type SessionRow } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import type { SessionContext } from "./session-context.ts";
import { sessionView } from "./session-view.ts";

/**
 * Guided by the reading · Written for me (GU2, D169): how a lesson is taught, chosen until its check is begun (GU4).
 * `GET /api/sessions/:id/lesson-mode` (what it is, whether it can be guided, what the other way costs, or that it is
 * kept) and `POST` { mode } (the concept's lessons are taught that way from now; this one is written so, or the one
 * kept is brought back).
 */

const ModeSchema = z.strictObject({ mode: z.enum(["guided", "written"]) });

/** A quick estimate, or none: the page must open even when prices can't be read. */
const quick = <T>(p: Promise<T>) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), 1500).unref())]).catch(() => null);

export async function lessonModeRoutes(ctx: SessionContext, s: SessionRow, method: string): Promise<void> {
  const { store } = ctx;
  const focus = (s.blueprint as Blueprint).focus;
  const assets = s.assets as unknown as SessionAssets;
  if (!focus || !assets.lesson) throw new HttpError(409, "conflict", "This lesson has nothing to teach another way.");
  const now: LessonMode = assets.lesson.guided ? "guided" : "written";
  if (method === "GET") {
    const other: LessonMode = now === "guided" ? "written" : "guided";
    // Switching to guided: not by a scan none of the tutor's models can see (GU3c), asked of them only then (and quickly).
    const config = await loadConfig(ctx.home);
    const read = other === "guided" ? await quick(guidedScans(store, ctx.home, s.goalId, focus.conceptId, config, ctx.deps.openrouterPrices, false)) : null;
    // (Not known in time: offered, and asking says why if it can't be.)
    const guidable = now === "guided" || (lessonModeFor(store, s.goalId, focus.conceptId).guidable && (read === null || read.readable));
    const kept = assets.otherLesson?.mode === other;
    let estimate = null;
    if (guidable && !kept && canSwitchLesson(s)) {
      const concepts = store.concepts(s.goalId);
      const concept = concepts.find((c) => c.id === focus.conceptId);
      // What the readings add to its prompt: the course's pages, the saved pages' text, the learner's notes.
      const chars = concept ? (lessonOptions(store, store.getGoal(s.goalId), concept, concepts, s.blueprint as Blueprint, sourcesFor(store, concept.id), other === "guided").sources?.length ?? 0) : 0;
      const ectx = { db: store.db, config, goalId: s.goalId, openrouter: ctx.deps.openrouterPrices };
      // And a scan's pages, as pictures (GU3c).
      estimate = config.models.primary ? await quick(other === "guided" ? guidedLessonEstimate(ectx, chars, read?.pages ?? 0) : writtenLessonEstimate(ectx, chars)) : null;
    }
    const concept = store.concepts(s.goalId).find((c) => c.id === focus.conceptId);
    sendJson(ctx.res, 200, { mode: now, guidable, length: concept ? { conceptId: concept.id, lessonLength: concept.lessonLength, autoLength: concept.autoLength } : null, canSwitch: guidable && canSwitchLesson(s), other: { mode: other, kept, estimate } });
    return;
  }
  if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  const { mode } = ModeSchema.parse(await readJsonBody(ctx.req));
  if (!canSwitchLesson(s)) throw new HttpError(409, "not_ready", "You've started this lesson's check, so it is taught as it was: choose for the next one.");
  if (mode === "guided" && !lessonModeFor(store, s.goalId, focus.conceptId).guidable) throw new HttpError(409, "conflict", "This lesson has no reading kept to be guided by.");
  try {
    const done = await ctx.preparer.switchMode(s, mode);
    // The concept's from now, once this lesson is taught so.
    setLessonMode(store, focus.conceptId, mode);
    sendJson(ctx.res, 200, { session: sessionView(store, done, true) });
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(409, err.code, err.message);
    throw err;
  }
}
