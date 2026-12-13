// A goal's sources (syllabus, exam spec, notes).
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import type { SourceView } from "../store-types.ts";
import type { StoreContext } from "./context.ts";

export function setSource(ctx: StoreContext, goalId: string, kind: SourceView["kind"], title: string, text: string): SourceView {
  ctx.store.getGoal(goalId);
  return ctx.db.tx(() => {
    ctx.db.run("DELETE FROM sources WHERE goal_id = ? AND kind = ?", goalId, kind);
    const id = ctx.db.run(
      "INSERT INTO sources (goal_id, kind, title, text, created_at) VALUES (?, ?, ?, ?, ?)",
      goalId,
      kind,
      title,
      text,
      ctx.iso(),
    ).lastInsertRowid;
    return ctx.store.sources(goalId).find((s) => s.id === id)!;
  });
}

export function sources(ctx: StoreContext, goalId: string): SourceView[] {
  return ctx.db.all<SourceView>(
    "SELECT id, kind, title, text, created_at AS createdAt FROM sources WHERE goal_id = ? ORDER BY id",
    goalId,
  );
}
