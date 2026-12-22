// Worksheets (D103): named, ordered sets of practice items.
// Each exported function is the body of the `Store` method of the same name, which is where it is documented.
import { randomUUID } from "node:crypto";
import { forgetUnusedTexts } from "../build-records.ts";
import { StateError } from "../errors.ts";
import { DEFAULT_WORKSHEET_HEADER, HEADER_FIELD_CHARS, HEADER_FIELDS_MAX, HEADER_LINE_CHARS, type WorksheetHeader, type WorksheetRow } from "../store-types.ts";
import type { StoreContext } from "./context.ts";

export function createWorksheet(ctx: StoreContext, goalId: string, title: string, itemIds: readonly string[], asked: number | null = null): WorksheetRow {
  return ctx.db.tx(() => {
    const id = randomUUID();
    // Letters and digits that aren't mistaken for each other on paper.
    const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let code = "";
    do code = Array.from({ length: 5 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
    while (ctx.db.get("SELECT 1 FROM worksheets WHERE code = ?", code));
    // It starts with the header the goal's worksheets use (WH1), if one was set; it is the sheet's own from then on.
    const header = goalWorksheetHeader(ctx, goalId);
    ctx.db.run("INSERT INTO worksheets (id, goal_id, code, title, asked, created_at, header) VALUES (?, ?, ?, ?, ?, ?, ?)", id, goalId, code, title, asked, ctx.iso(), JSON.stringify(header));
    itemIds.forEach((itemId, i) => ctx.db.run("INSERT INTO worksheet_items (worksheet_id, item_id, position) VALUES (?, ?, ?)", id, itemId, i));
    ctx.store.addJournal(goalId, "practice", `Worksheet "${title}" made: ${itemIds.length} problem${itemIds.length === 1 ? "" : "s"}.`);
    return ctx.store.worksheet(id);
  });
}

export function worksheet(ctx: StoreContext, id: string): WorksheetRow {
  const r = ctx.db.get<{ id: string; goal_id: string; code: string; title: string; asked: number | null; created_at: string; header: string | null }>("SELECT * FROM worksheets WHERE id = ? OR code = ?", id, id.toUpperCase());
  if (!r) throw new StateError("not_found", "Worksheet not found.");
  const itemIds = ctx.db.all<{ item_id: string }>("SELECT item_id FROM worksheet_items WHERE worksheet_id = ? ORDER BY position", r.id).map((x) => x.item_id);
  return { id: r.id, goalId: r.goal_id, code: r.code, title: r.title, header: readHeader(r.header), asked: r.asked, createdAt: r.created_at, itemIds };
}

/** A header as kept (JSON), read leniently: what is missing or unusable is the default's. */
export function readHeader(json: string | null): WorksheetHeader {
  if (!json) return DEFAULT_WORKSHEET_HEADER;
  let raw: Partial<Record<keyof WorksheetHeader, unknown>>;
  try {
    raw = JSON.parse(json) as typeof raw;
  } catch {
    return DEFAULT_WORKSHEET_HEADER;
  }
  return tidyHeader({
    instructions: typeof raw.instructions === "string" ? raw.instructions : null,
    byline: typeof raw.byline === "string" ? raw.byline : null,
    fields: Array.isArray(raw.fields) ? raw.fields.filter((f): f is string => typeof f === "string") : DEFAULT_WORKSHEET_HEADER.fields,
    showGrade: typeof raw.showGrade === "boolean" ? raw.showGrade : true,
  });
}

/** A header kept to its limits: lines trimmed (empty is none), the blanks trimmed, each once, four at most. */
export function tidyHeader(h: WorksheetHeader): WorksheetHeader {
  const line = (t: string | null) => t?.replace(/\s+/g, " ").trim().slice(0, HEADER_LINE_CHARS) || null;
  const fields: string[] = [];
  for (const f of h.fields) {
    const name = f.replace(/\s+/g, " ").trim().slice(0, HEADER_FIELD_CHARS);
    if (name && !fields.some((x) => x.toLowerCase() === name.toLowerCase())) fields.push(name);
  }
  return { instructions: line(h.instructions), byline: line(h.byline), fields: fields.slice(0, HEADER_FIELDS_MAX), showGrade: h.showGrade };
}

/** The header a goal's new worksheets start with: the one set for it, else the default. */
export function goalWorksheetHeader(ctx: StoreContext, goalId: string): WorksheetHeader {
  const r = ctx.db.get<{ worksheet_header: string | null }>("SELECT worksheet_header FROM goals WHERE id = ?", goalId);
  return readHeader(r?.worksheet_header ?? null);
}

/**
 * Change a worksheet's title and header (WH1). `asDefault`: the goal's new worksheets start with this header too
 * (the title stays the sheet's own).
 */
export function setWorksheetHeader(ctx: StoreContext, id: string, title: string, header: WorksheetHeader, asDefault: boolean): WorksheetRow {
  const w = worksheet(ctx, id);
  const kept = JSON.stringify(tidyHeader(header));
  const name = title.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!name) throw new StateError("conflict", "A worksheet needs a title.");
  ctx.db.tx(() => {
    ctx.db.run("UPDATE worksheets SET title = ?, header = ? WHERE id = ?", name, kept, w.id);
    if (asDefault) ctx.db.run("UPDATE goals SET worksheet_header = ? WHERE id = ?", kept, w.goalId);
  });
  return worksheet(ctx, w.id);
}

export function worksheets(ctx: StoreContext, goalId: string): (Omit<WorksheetRow, "itemIds" | "asked" | "header"> & { problems: number; answered: number; right: number })[] {
  // One whose problems are all gone (their concepts were removed, or the roadmap was rebuilt) is gone with them.
  const gone = ctx.db.run("DELETE FROM worksheets WHERE goal_id = ? AND NOT EXISTS (SELECT 1 FROM worksheet_items wi WHERE wi.worksheet_id = worksheets.id)", goalId).changes;
  // Its record of how it was made went with it (PX2): so does text no other record uses.
  if (gone > 0) forgetUnusedTexts(ctx.db);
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
  // Its record of how it was made went with it (PX2): so does text no other record uses.
  forgetUnusedTexts(ctx.db);
  ctx.store.addJournal(w.goalId, "practice", `Worksheet "${w.title}" deleted; its problems stay as practice.`);
}

export function worksheetItemIds(ctx: StoreContext, conceptId: string): Set<string> {
  // (A homework's problems too (HW3): they are answered there.)
  return new Set(ctx.db.all<{ id: string }>("SELECT i.id FROM items i JOIN worksheet_items w ON w.item_id = i.id WHERE i.concept_id = ? UNION SELECT i.id FROM items i JOIN assignment_questions q ON q.item_id = i.id WHERE i.concept_id = ?", conceptId, conceptId).map((r) => r.id));
}
