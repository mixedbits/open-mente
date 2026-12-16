import { removeFigureFiles } from "../goal/document.ts";
import { removePdfFile } from "../goal/pdf.ts";
import { planBuildsFor } from "../planner/builds.ts";
import { atLeastProficient } from "../state/mastery.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { GoalPatchSchema, GoalSchema } from "./learner-schemas.ts";
import {
  displayPath,
  goalSummary,
  moveGoalFolderToTrash,
  requireStore,
  revealInFileManager,
  stateToHttp,
  trashStamp,
  type RouteContext,
} from "./learner-shared.ts";

/** The routes about goals: `/api/goals`, `/api/goals/:id` and `/api/goals/:id/reveal`. */
export async function handleGoalRoutes(ctx: RouteContext, path: string, method: string): Promise<boolean> {
  if (path === "/api/goals") {
    const store = requireStore(ctx.deps);
    if (method === "GET") {
      listGoals(ctx, store);
      return true;
    }
    if (method === "POST") {
      await createGoal(ctx, store);
      return true;
    }
  }

  const reveal = /^\/api\/goals\/([A-Za-z0-9-]+)\/reveal$/.exec(path);
  if (reveal && method === "POST") {
    await revealGoalFolder(ctx, requireStore(ctx.deps), reveal[1]!);
    return true;
  }

  const goal = /^\/api\/goals\/([A-Za-z0-9-]+)$/.exec(path);
  if (goal && method === "PATCH") {
    await editGoal(ctx, requireStore(ctx.deps), goal[1]!);
    return true;
  }
  if (goal && method === "DELETE") {
    await deleteGoal(ctx, requireStore(ctx.deps), goal[1]!);
    return true;
  }
  if (goal && method === "GET") {
    await readGoal(ctx, requireStore(ctx.deps), goal[1]!);
    return true;
  }

  return false;
}

/** GET /api/goals */
function listGoals({ res }: RouteContext, store: Store): void {
  // Sub-goals carry their parent's slug, so lists can nest them.
  const all = store.listGoals();
  const slugOf = new Map(all.map((g) => [g.id, g.slug]));
  const parentSlug = (g: Goal) => {
    if (!g.parentGoalId) return null;
    return slugOf.get(g.parentGoalId) ?? null;
  };
  sendJson(res, 200, { goals: all.map((g) => ({ ...g, parentSlug: parentSlug(g), progress: progressOf(store, g) })) });
}

/** How far a goal is, for its bar in the sidebar: the share of its required concepts that are proficient or mastered (0 with none). */
function progressOf(store: Store, goal: Goal): number {
  const required = store.concepts(goal.id).filter((c) => !c.optional);
  if (!required.length) return 0;
  return required.filter((c) => atLeastProficient(c.status)).length / required.length;
}

/** How a document pasted with a new goal is kept. Courses and exams: the syllabus or spec. Other goals: the learner's own document to build from. */
function pastedSourceFor(goal: Goal) {
  if (goal.kind === "exam") return { kind: "exam_spec", title: "Exam specification" } as const;
  if (goal.kind === "course") return { kind: "syllabus", title: "Course syllabus" } as const;
  return { kind: "notes", title: "Your document" } as const;
}

/** POST /api/goals */
async function createGoal({ req, res, home }: RouteContext, store: Store): Promise<void> {
  const body = GoalSchema.parse(await readJsonBody(req));
  const profile = store.getProfile();
  if (!profile) throw new HttpError(409, "profile_required", "Set up your profile first.");
  const { sourceText, ...goalInput } = body;
  const goal = store.createGoal({ ...goalInput, language: body.language ?? profile.language });
  if (sourceText && sourceText.length >= 20) {
    const source = pastedSourceFor(goal);
    store.setSource(goal.id, source.kind, source.title, sourceText);
  }
  const workspace = await writeGoalWorkspace(store, home, goal.id);
  sendJson(res, 201, goalSummary(store, goal.id, workspace));
}

/** POST /api/goals/:id/reveal — open the goal's folder in the file manager. */
async function revealGoalFolder({ deps, res, home }: RouteContext, store: Store, goalRef: string): Promise<void> {
  try {
    // Only ever opens the goal's own workspace folder, never a caller-supplied path.
    const dir = await writeGoalWorkspace(store, home, store.getGoal(goalRef).id);
    await (deps.reveal ?? revealInFileManager)(dir);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    if (err instanceof StateError) stateToHttp(err);
    throw new HttpError(500, "reveal_failed", "Couldn't open the folder.");
  }
}

// PATCH /api/goals/:id — edit settings. The plan's time fit is recomputed on the next read; the goal, target and
// starting point of an approved roadmap change only with `rebuild` and before any progress (409 otherwise).
async function editGoal({ req, res, home }: RouteContext, store: Store, goalRef: string): Promise<void> {
  const { rebuild, ...patch } = GoalPatchSchema.parse(await readJsonBody(req));
  try {
    const current = store.getGoal(goalRef);
    const goal = store.updateGoal(current.id, patch, { rebuild: rebuild === true });
    const workspace = await writeGoalWorkspace(store, home, goal.id);
    sendJson(res, 200, goalSummary(store, goal.id, workspace));
  } catch (err) {
    stateToHttp(err);
  }
}

// DELETE /api/goals/:id — remove the goal; its files move to ~/.openmente/trash so nothing is lost.
async function deleteGoal({ res, home }: RouteContext, store: Store, goalRef: string): Promise<void> {
  try {
    // Its sub-goals go with it (the database cascades); their folders move to the trash too.
    const doomed = store.getGoal(goalRef);
    const below = store.descendants(doomed.id);
    await stopPlanBuilds(store, [doomed, ...below]);
    const figureFiles = figureFilesOf(store, [doomed, ...below]);
    const goal = store.deleteGoal(goalRef);
    await removeFigureFiles(home, figureFiles);
    for (const g of [goal, ...below]) await removePdfFile(home, g.id);
    let trashedTo: string | null = null;
    const stamp = trashStamp();
    for (const g of [goal, ...below]) {
      const to = await moveGoalFolderToTrash(home, g.slug, stamp);
      if (to && g.id === goal.id) trashedTo = to;
    }
    sendJson(res, 200, { ok: true, trashedTo: trashedTo ? displayPath(trashedTo) : null });
  } catch (err) {
    stateToHttp(err);
  }
}

/** A roadmap being built for a goal that goes has nowhere to go: stop the planner. */
async function stopPlanBuilds(store: Store, goals: Goal[]): Promise<void> {
  const builds = planBuildsFor(store);
  for (const g of goals) {
    if (builds.cancel(g.id)) await builds.settled(g.id);
  }
}

/** The figures of a goal's course document (D97) are files: they go with it. */
function figureFilesOf(store: Store, goals: Goal[]): string[] {
  return goals.flatMap((g) => store.db.all<{ file: string }>("SELECT file FROM figures WHERE goal_id = ?", g.id).map((r) => r.file));
}

/** GET /api/goals/:id */
async function readGoal({ res, home }: RouteContext, store: Store, goalRef: string): Promise<void> {
  try {
    const goal = store.getGoal(goalRef);
    const workspace = await writeGoalWorkspace(store, home, goal.id);
    sendJson(res, 200, goalSummary(store, goal.id, workspace));
  } catch (err) {
    stateToHttp(err);
  }
}
