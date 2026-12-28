import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import type { StoreContext } from "./context.ts";

export interface GoalFolder {
  id: string;
  name: string;
}

export function listGoalFolders({ db, store }: StoreContext): GoalFolder[] {
  const owner = store.currentLearner();
  if (!owner) return [];
  return db.all<GoalFolder>("SELECT id, name FROM goal_folders WHERE learner_id = ? ORDER BY name_key", owner.id);
}

function requireFolder(ctx: StoreContext, id: string, owner: string) {
  if (!ctx.db.get("SELECT 1 FROM goal_folders WHERE id = ? AND learner_id = ?", id, owner))
    throw new StateError("not_found", "Folder not found.");
}

export function saveGoalFolder(ctx: StoreContext, input: string, existing?: string): GoalFolder {
  const name = input.trim().normalize("NFC");
  if (!name || name.length > 80 || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(name))
    throw new StateError("invalid", "Use a folder name of 1 to 80 characters on one line.");
  const key = name.toLowerCase();
  return ctx.db.tx(() => {
    const owner = ctx.store.currentLearnerId();
    const id = existing ?? randomUUID();
    if (existing !== undefined) requireFolder(ctx, id, owner);
    if (ctx.db.get("SELECT 1 FROM goal_folders WHERE learner_id = ? AND name_key = ? AND id <> ?", owner, key, id))
      throw new StateError("conflict", "You already have a folder with this name.");
    if (existing === undefined)
      ctx.db.run("INSERT INTO goal_folders (id, learner_id, name, name_key) VALUES (?, ?, ?, ?)", id, owner, name, key);
    else ctx.db.run("UPDATE goal_folders SET name = ?, name_key = ? WHERE id = ? AND learner_id = ?", name, key, id, owner);
    return { id, name };
  });
}

export function moveGoal(ctx: StoreContext, goalId: string, folderId: string | null) {
  ctx.db.tx(() => {
    const owner = ctx.store.currentLearnerId();
    const goal = ctx.db.get<{ parent_goal_id: string | null; space: number }>(
      "SELECT parent_goal_id, space FROM goals WHERE id = ? AND learner_id = ?",
      goalId,
      owner,
    );
    if (!goal) throw new StateError("not_found", "Goal not found.");
    if (goal.parent_goal_id || goal.space) throw new StateError("invalid", "Only top-level study goals can move into folders.");
    if (folderId !== null) requireFolder(ctx, folderId, owner);
    ctx.db.run("UPDATE goals SET folder_id = ? WHERE id = ? AND learner_id = ?", folderId, goalId, owner);
  });
}

export function deleteGoalFolder(ctx: StoreContext, id: string) {
  const result = ctx.db.run("DELETE FROM goal_folders WHERE id = ? AND learner_id = ?", id, ctx.store.currentLearnerId());
  if (!result.changes) throw new StateError("not_found", "Folder not found.");
}
