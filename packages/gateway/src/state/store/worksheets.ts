// Worksheets (D103): named, ordered sets of practice items.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { StateError } from "../errors.ts";
import type { WorksheetRow } from "../store-types.ts";
import type { StoreContext } from "./context.ts";

export function createWorksheet(ctx: StoreContext, goalId: string, title: string, itemIds: readonly string[], asked: number | null = null): WorksheetRow {
  return ctx.db.tx(() => {
    const id = randomUUID();
    // Letters and digits that aren't mistaken for each other on paper.
    const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let code = "";
    do code = Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
    while (ctx.db.get("SELECT 1 FROM worksheets WHERE code = ?", code));
    ctx.db.run("INSERT INTO worksheets (id, goal_id, code, title, asked, created_at) VALUES (?, ?, ?, ?, ?, ?)", id, goalId, code, title, asked, ctx.iso());
    itemIds.forEach((itemId, i) => ctx.db.run("INSERT INTO worksheet_items (worksheet_id, item_id, position) VALUES (?, ?, ?)", id, itemId, i));
    ctx.store.addJournal(goalId, "practice", `Worksheet "${title}" made: ${itemIds.length} problem${itemIds.length === 1 ? "" : "s"}.`);
    return ctx.store.worksheet(id);
  });
}

export function worksheet(ctx: StoreContext, id: string): WorksheetRow {
  const r = ctx.db.get<{ id: string; goal_id: string; code: string; title: string; asked: number | null; created_at: string }>("SELECT * FROM worksheets WHERE id = ? OR code = ?", id, id.toUpperCase());
  if (!r) throw new StateError("not_found", "Worksheet not found.");
  const itemIds = ctx.db.all<{ item_id: string }>("SELECT item_id FROM worksheet_items WHERE worksheet_id = ? ORDER BY position", r.id).map((x) => x.item_id);
  return { id: r.id, goalId: r.goal_id, code: r.code, title: r.title, asked: r.asked, createdAt: r.created_at, itemIds };
}

export function worksheets(ctx: StoreContext, goalId: string): (Omit<WorksheetRow, "itemIds" | "asked"> & { problems: number; answered: number; right: number })[] {
  // One whose problems are all gone (their concepts were removed, or the roadmap was rebuilt) is gone with them.
  ctx.db.run("DELETE FROM worksheets WHERE goal_id = ? AND NOT EXISTS (SELECT 1 FROM worksheet_items wi WHERE wi.worksheet_id = worksheets.id)", goalId);
  return ctx.db
    .all<{ id: string; goal_id: string; code: string; title: string; created_at: string; problems: number; answered: number; right: number }>(
      `SELECT w.*, COUNT(wi.item_id) AS problems,
         COALESCE(SUM((SELECT 1 FROM attempts a WHERE a.item_id = wi.item_id LIMIT 1)), 0) AS answered,
         COALESCE(SUM((SELECT a.correct FROM attempts a WHERE a.item_id = wi.item_id ORDER BY a.ts, a.id LIMIT 1)), 0) AS right
       FROM worksheets w LEFT JOIN worksheet_items wi ON wi.worksheet_id = w.id WHERE w.goal_id = ? GROUP BY w.id ORDER BY w.created_at DESC, w.rowid DESC`,
      goalId,
    )
    .map((r) => ({ id: r.id, goalId: r.goal_id, code: r.code, title: r.title, createdAt: r.created_at, problems: r.problems, answered: r.answered, right: r.right }));
}

export function pruneWorksheets(
  ctx: StoreContext,
  keep: (item: { pack: string; type: string }, concept: { title: string; masteryCriteria: string }) => boolean,
  untouched: (worksheet: { goalId: string; code: string }) => boolean = () => true,
): number {
  const rows = ctx.db.all<{ worksheet_id: string; goal_id: string; code: string; item_id: string; pack: string; type: string; title: string; mastery_criteria: string }>(
    `SELECT wi.worksheet_id, w.goal_id, w.code, wi.item_id, i.pack, i.type, c.title, c.mastery_criteria
       FROM worksheet_items wi JOIN worksheets w ON w.id = wi.worksheet_id JOIN items i ON i.id = wi.item_id JOIN concepts c ON c.id = i.concept_id
      WHERE NOT EXISTS (SELECT 1 FROM worksheet_items started JOIN attempts a ON a.item_id = started.item_id WHERE started.worksheet_id = wi.worksheet_id)`,
  );
  const drop = rows.filter((r) => !keep({ pack: r.pack, type: r.type }, { title: r.title, masteryCriteria: r.mastery_criteria }) && untouched({ goalId: r.goal_id, code: r.code }));
  ctx.db.tx(() => {
    for (const r of drop) {
      ctx.db.run("DELETE FROM worksheet_items WHERE worksheet_id = ? AND item_id = ?", r.worksheet_id, r.item_id);
      ctx.db.run("UPDATE worksheets SET asked = asked - 1 WHERE id = ? AND asked IS NOT NULL", r.worksheet_id);
    }
  });
  return drop.length;
}

export function deleteWorksheet(ctx: StoreContext, id: string): void {
  const w = ctx.store.worksheet(id);
  ctx.db.run("DELETE FROM worksheets WHERE id = ?", w.id);
  ctx.store.addJournal(w.goalId, "practice", `Worksheet "${w.title}" deleted; its problems stay as practice.`);
}

export function worksheetItemIds(ctx: StoreContext, conceptId: string): Set<string> {
  return new Set(ctx.db.all<{ id: string }>("SELECT i.id FROM items i JOIN worksheet_items w ON w.item_id = i.id WHERE i.concept_id = ?", conceptId).map((r) => r.id));
}
