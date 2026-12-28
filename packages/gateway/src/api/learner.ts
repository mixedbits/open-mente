import type { IncomingMessage, ServerResponse } from "node:http";
import { openmenteHome } from "../config.ts";
import { handleConceptRoutes } from "./learner-concept-routes.ts";
import { handleGoalFolders } from "./goal-folders.ts";
import { handleResearchFolders } from "./research-folders.ts";
import { handleGoalRoutes } from "./learner-goal-routes.ts";
import { handleProfileRoutes } from "./learner-profile-routes.ts";
import type { LearnerDeps, RouteContext } from "./learner-shared.ts";

export { displayPath, revealInFileManager, type LearnerDeps } from "./learner-shared.ts";

/** Handles `/api/profile` and `/api/goals*`. Returns false if the route isn't ours. */
export async function handleLearner(deps: LearnerDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const ctx: RouteContext = { deps, req, res, home: deps.home ?? openmenteHome() };
  const method = req.method ?? "GET";

  // No path belongs to two of these, so each is asked in turn until one answers.
  if (await handleProfileRoutes(ctx, path, method)) return true;
  if (await handleGoalFolders(ctx, path, method)) return true;
  if (await handleResearchFolders(ctx, path, method)) return true;
  if (await handleGoalRoutes(ctx, path, method)) return true;
  return handleConceptRoutes(ctx, path, method);
}
