// A goal's journal.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import type { JournalEntry } from "../store-types.ts";
import type { StoreContext } from "./context.ts";

export function addJournal(ctx: StoreContext, goalId: string, kind: string, text: string): void {
  ctx.db.run("INSERT INTO journal (goal_id, ts, kind, text) VALUES (?, ?, ?, ?)", goalId, ctx.iso(), kind, text);
}

export function journal(ctx: StoreContext, goalId: string): JournalEntry[] {
  return ctx.db.all<JournalEntry>("SELECT ts, kind, text FROM journal WHERE goal_id = ? ORDER BY ts, id", goalId);
}
