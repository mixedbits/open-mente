import type { IncomingMessage, ServerResponse } from "node:http";
import { ModelCallError } from "../models/runtime.ts";
import type { PlanBuilds } from "../planner/builds.ts";
import type { PlanProgress } from "../planner/planner.ts";
import type { LessonQueue } from "../session/queue.ts";
import type { SessionPreparer } from "../session/prepare.ts";
import type { Fields } from "../standing/fields.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { HttpError } from "./http.ts";
import type { LearnerDeps } from "./learner.ts";
import { friendlyModelError, type SetupDeps } from "./setup.ts";

/** `lessonQueue`: where starting the roadmap over with a chosen prompt (PX3) puts its build. */
export type PlanDeps = SetupDeps & LearnerDeps & { preparer?: SessionPreparer; fields?: Fields; lessonQueue?: LessonQueue };

/** What every plan route works with: resolved once by `handlePlan`, then passed to the route's function. */
export interface PlanContext {
  deps: PlanDeps;
  store: Store;
  goal: Goal;
  home: string;
  builds: PlanBuilds;
  req: IncomingMessage;
  res: ServerResponse;
}

/** For a `catch`: a state error becomes a 404 (not found) or a 409 (anything else); any other error is thrown as it is. */
export function rethrowStateError(err: unknown): never {
  if (err instanceof StateError) {
    const status = err.code === "not_found" ? 404 : 409;
    throw new HttpError(status, err.code, err.message);
  }
  throw err;
}

/** A failed model call, in words for the learner, naming the provider it was sent to. */
export function modelErrorMessage(err: ModelCallError): string {
  const provider = err.ref.split("/")[0] ?? "The model";
  return friendlyModelError(err.message, provider);
}

/** Passes progress on, with "writing" updates throttled to roughly every 400 characters. */
export function throttleWriting(onProgress: (p: PlanProgress) => void): (p: PlanProgress) => void {
  let lastWriting = 0;
  return (p) => {
    if (p.stage === "writing") {
      if (p.chars - lastWriting < 400) return;
      lastWriting = p.chars;
    }
    onProgress(p);
  };
}
