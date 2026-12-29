import { randomUUID } from "node:crypto";
import { PACKS } from "../planner/draft.ts";
import { forgetUnusedTexts } from "./build-records.ts";
import { StateError } from "./errors.ts";
import { checkHours, checkText, conceptId, hours, milestoneId, mTitle, place, q, rename, setMilestone, setPrereqs, titleOf, type ChangeContext, type ChangeOf, type RoadmapChange } from "./roadmap-change-state.ts";

/** Makes one change of the set: checks it, writes it, and adds its line(s) for the learner. */
export function applyChange(ctx: ChangeContext, change: RoadmapChange): void {
  switch (change.op) {
    case "add":
      return addConcept(ctx, change);
    case "remove":
      return removeConcept(ctx, change);
    case "known":
      return markKnown(ctx, change);
    case "sameAs":
      return studyInOtherGoal(ctx, change);
    case "studyHere":
      return studyHere(ctx, change);
    case "move":
      return moveConcept(ctx, change);
    case "edit":
      return editConcept(ctx, change);
    case "addMilestone":
      return addMilestone(ctx, change);
    case "editMilestone":
      return editMilestone(ctx, change);
    default:
      ctx.fail("That isn't a change a roadmap can have.");
  }
}

function addConcept(ctx: ChangeContext, change: ChangeOf<"add">): void {
  const { db, store, refs, order, milestoneOf } = ctx;
  if (refs.has(change.key) || order.includes(change.key)) ctx.fail(`The key ${q(change.key)} is already in use.`);
  const title = checkText(ctx, "A concept's title", change.title, 2, 120);
  const masteryCriteria = checkText(ctx, "What mastering it means", change.masteryCriteria, 5, 500);
  const m = milestoneId(ctx, change.milestone);
  const after = change.after ? conceptId(ctx, change.after) : change.after;
  let id: string;
  try {
    const pack = change.pack && PACKS.includes(change.pack) ? change.pack : "general";
    const kind = change.kind === "skill" ? "skill" : "knowledge";
    id = store.addConcept(ctx.goalId, { title, pack, kind, masteryCriteria, estHours: checkHours(ctx, change.estHours) });
  } catch (err) {
    return ctx.fail((err as Error).message);
  }
  refs.set(change.key, id);
  ctx.newKey.set(id, change.key);
  setMilestone(ctx, id, after ? (milestoneOf.get(after) ?? m) : m);
  place(ctx, id, m, after);
  setPrereqs(ctx, id, change.prereqs ?? []);
  // Something new to learn in a milestone already passed: it is open again.
  db.run("UPDATE milestones SET passed_at = NULL WHERE id = ?", milestoneOf.get(id)!);
  ctx.lines.push(`Add ${q(title)} to ${q(mTitle(db, milestoneOf.get(id)!))} (about ${hours(change.estHours)})`);
}

function removeConcept(ctx: ChangeContext, change: ChangeOf<"remove">): void {
  const { db, refs } = ctx;
  const id = conceptId(ctx, change.concept);
  const title = titleOf(db, id);
  refuseRemoving(ctx, id, title);
  // What needed it now needs what it needed.
  const before = db.all<{ from_concept: string }>("SELECT from_concept FROM prereqs WHERE to_concept = ?", id).map((r) => r.from_concept);
  const dependents = db.all<{ to_concept: string }>("SELECT to_concept FROM prereqs WHERE from_concept = ?", id).map((r) => r.to_concept);
  for (const d of dependents) for (const p of before) db.run("INSERT OR IGNORE INTO prereqs (from_concept, to_concept) VALUES (?, ?)", p, d);
  db.run("DELETE FROM concepts WHERE id = ?", id);
  // Its records of how things were made went with it (PX1, PX2): so does text no other record uses.
  forgetUnusedTexts(db);
  ctx.order.splice(ctx.order.indexOf(id), 1);
  ctx.milestoneOf.delete(id);
  for (const [k, v] of refs) if (v === id) refs.delete(k);
  ctx.lines.push(`Remove ${q(title)}`);
}

/** A concept that can't be removed: one with work recorded on it, a roadmap of its own, or studied across goals. */
function refuseRemoving(ctx: ChangeContext, id: string, title: string): void {
  const { db } = ctx;
  const n = (sql: string) => db.get<{ n: number }>(sql, id)!.n;
  const work =
    n("SELECT COUNT(*) AS n FROM evidence WHERE concept_id = ?") +
    n("SELECT COUNT(*) AS n FROM cards WHERE concept_id = ?") +
    n("SELECT COUNT(*) AS n FROM attempts a JOIN items i ON i.id = a.item_id WHERE i.concept_id = ?") +
    n("SELECT COUNT(*) AS n FROM sessions WHERE started_at IS NOT NULL AND json_extract(blueprint, '$.focus.conceptId') = ?");
  if (work) ctx.fail(`${q(title)} has work recorded on it (lessons, answers or flashcards), so it can't be removed here. It can be moved or renamed.`);
  if (ctx.store.hasOwnRoadmap(id)) ctx.fail(`${q(title)} has a roadmap of its own, so it can't be removed here.`);
  // (Its work is on the other goal's concept: taking it out of this roadmap is a different decision from studying it once.)
  if (db.get("SELECT 1 FROM concepts WHERE id = ? AND same_as IS NOT NULL", id)) ctx.fail(`${q(title)} is studied in another goal, so it can't be removed here. It can be studied here again first.`);
  if (db.get("SELECT 1 FROM concepts WHERE same_as = ?", id)) ctx.fail(`Another goal studies ${q(title)} as its own concept, so it can't be removed here.`);
}

function markKnown(ctx: ChangeContext, change: ChangeOf<"known">): void {
  const { db } = ctx;
  const id = conceptId(ctx, change.concept);
  const row = db.get<{ title: string; placed_at: string | null; same_as: string | null }>("SELECT title, placed_at, same_as FROM concepts WHERE id = ?", id)!;
  if (row.same_as) ctx.fail(`${q(row.title)} is studied in another goal: mark it there.`);
  // (One with a roadmap of its own is mastered when that roadmap is: a mark here would change nothing.)
  if (ctx.store.hasOwnRoadmap(id)) ctx.fail(`${q(row.title)} has a roadmap of its own: it is known when that roadmap is done.`);
  if (row.placed_at) ctx.fail(`${q(row.title)} is already marked as known.`);
  db.run("UPDATE concepts SET placed_at = ? WHERE id = ?", ctx.now, id);
  ctx.lines.push(`Mark ${q(row.title)} as already known: lessons move past it`);
}

function studyInOtherGoal(ctx: ChangeContext, change: ChangeOf<"sameAs">): void {
  const { db, store } = ctx;
  const id = conceptId(ctx, change.concept);
  const title = titleOf(db, id);
  const other = db.get<{ title: string; statement: string; same_as: string | null }>("SELECT c.title, c.same_as, g.statement FROM concepts c JOIN goals g ON g.id = c.goal_id WHERE c.id = ?", change.other);
  if (!other) return ctx.fail(`The other goal's concept that ${q(title)} was to be studied as is no longer there.`);
  // (Linking would follow it to a third goal, which isn't what was proposed.)
  if (other.same_as) ctx.fail(`${q(other.title)} is itself studied in another goal now, so ${q(title)} can't be studied as it.`);
  if (db.get("SELECT 1 FROM concepts WHERE id = ? AND same_as = ?", id, change.other)) ctx.fail(`${q(title)} is already studied as ${q(other.title)}.`);
  try {
    // (The same rules as linking by hand: not within one goal's family, not during a lesson on it, not a big topic.)
    // A lesson prepared there rests on where that concept stood before this one's work joined it.
    store.discardUnstartedSessions(store.linkSameAs(id, change.other).otherGoalId);
  } catch (err) {
    if (!(err instanceof StateError)) throw err;
    ctx.fail(`${q(title)} can't be studied as ${q(other.title)}: ${err.message}`);
  }
  ctx.lines.push(`Study ${q(title)} once, in ${q(other.statement)}, where it is ${q(other.title)}: work done on it here goes there, and it counts here when it is mastered there`);
}

function studyHere(ctx: ChangeContext, change: ChangeOf<"studyHere">): void {
  const id = conceptId(ctx, change.concept);
  const title = titleOf(ctx.db, id);
  if (!ctx.db.get("SELECT 1 FROM concepts WHERE id = ? AND same_as IS NOT NULL", id)) ctx.fail(`${q(title)} is already studied here.`);
  ctx.store.unlinkSameAs(id);
  ctx.lines.push(`Study ${q(title)} here again, not in the other goal`);
}

function moveConcept(ctx: ChangeContext, change: ChangeOf<"move">): void {
  const { db, milestoneOf } = ctx;
  const id = conceptId(ctx, change.concept);
  if (change.milestone === undefined && change.after === undefined) ctx.fail("A move says which milestone, or which concept it comes after.");
  const after = change.after ? conceptId(ctx, change.after) : change.after;
  // The milestone it goes to: the one named, else that of the concept it comes after, else its own.
  let m: string | undefined;
  if (change.milestone !== undefined) m = milestoneId(ctx, change.milestone);
  else if (after) m = milestoneOf.get(after);
  else m = milestoneOf.get(id);
  if (after && m && milestoneOf.get(after) !== m) ctx.fail(`${q(titleOf(db, after))} isn't in ${q(mTitle(db, m))}.`);
  const from = milestoneOf.get(id);
  if (m && m !== from) {
    setMilestone(ctx, id, m);
    const placed = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM concepts WHERE id = ? AND placed_at IS NOT NULL", id)!.n;
    if (!placed) db.run("UPDATE milestones SET passed_at = NULL WHERE id = ? AND NOT EXISTS (SELECT 1 FROM mastery WHERE concept_id = ? AND proficient_at IS NOT NULL)", m, id);
  }
  place(ctx, id, m, after);
  let line = `Move ${q(titleOf(db, id))}`;
  if (m && m !== from) line += ` to ${q(mTitle(db, m))}`;
  if (after) line += `, after ${q(titleOf(db, after))}`;
  else if (after === null) line += ", to the start of its milestone";
  ctx.lines.push(line);
}

function editConcept(ctx: ChangeContext, change: ChangeOf<"edit">): void {
  const { db } = ctx;
  const id = conceptId(ctx, change.concept);
  const was = db.get<{ title: string; mastery_criteria: string; est_hours: number | null }>("SELECT title, mastery_criteria, est_hours FROM concepts WHERE id = ?", id)!;
  const said: string[] = [];
  if (change.title !== undefined && change.title.trim() !== was.title) {
    const title = checkText(ctx, "A concept's title", change.title, 2, 120);
    rename(ctx, id, title);
    said.push(`Rename ${q(was.title)} to ${q(title)}`);
  }
  const title = titleOf(db, id);
  if (change.masteryCriteria !== undefined && change.masteryCriteria.trim() !== was.mastery_criteria) {
    const criteria = checkText(ctx, "What mastering it means", change.masteryCriteria, 5, 500);
    db.run("UPDATE concepts SET mastery_criteria = ? WHERE id = ?", criteria, id);
    said.push(`${q(title)}: mastering it now means: ${criteria}`);
  }
  if (change.estHours !== undefined && change.estHours !== was.est_hours) {
    const next = change.estHours === null ? null : checkHours(ctx, change.estHours);
    db.run("UPDATE concepts SET est_hours = ? WHERE id = ?", next, id);
    said.push(next === null ? `${q(title)}: its hours are not set` : `${q(title)}: about ${hours(next)}${was.est_hours ? ` (was ${hours(was.est_hours)})` : ""}`);
  }
  if (change.prereqs !== undefined) {
    setPrereqs(ctx, id, change.prereqs);
    const needs = db.all<{ title: string }>("SELECT c.title FROM prereqs p JOIN concepts c ON c.id = p.from_concept WHERE p.to_concept = ? ORDER BY c.position", id).map((r) => q(r.title));
    said.push(needs.length ? `${q(title)} now needs first: ${needs.join(", ")}` : `${q(title)} no longer needs anything first`);
  }
  if (!said.length) ctx.fail(`Nothing would change in ${q(was.title)}.`);
  ctx.lines.push(...said);
}

function addMilestone(ctx: ChangeContext, change: ChangeOf<"addMilestone">): void {
  const { milestones, mRefs } = ctx;
  if (mRefs.has(change.key) || milestones.includes(change.key)) ctx.fail(`The key ${q(change.key)} is already in use.`);
  const title = checkText(ctx, "A milestone's title", change.title, 2, 120);
  const checkpoint = checkText(ctx, "A milestone's checkpoint", change.checkpoint, 5, 600);
  const after = change.after ? milestoneId(ctx, change.after) : null;
  const id = randomUUID();
  ctx.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES (?, ?, ?, ?, ?)", id, ctx.goalId, title, checkpoint, milestones.length);
  if (change.after === null) milestones.unshift(id);
  else milestones.splice(after ? milestones.indexOf(after) + 1 : milestones.length, 0, id);
  mRefs.set(change.key, id);
  ctx.lines.push(`New milestone ${q(title)}`);
}

function editMilestone(ctx: ChangeContext, change: ChangeOf<"editMilestone">): void {
  const { db } = ctx;
  const id = milestoneId(ctx, change.milestone);
  const was = db.get<{ title: string; checkpoint: string }>("SELECT title, checkpoint FROM milestones WHERE id = ?", id)!;
  const said: string[] = [];
  if (change.title !== undefined && change.title.trim() !== was.title) {
    const title = checkText(ctx, "A milestone's title", change.title, 2, 120);
    db.run("UPDATE milestones SET title = ? WHERE id = ?", title, id);
    said.push(`Rename the milestone ${q(was.title)} to ${q(title)}`);
  }
  if (change.checkpoint !== undefined && change.checkpoint.trim() !== was.checkpoint) {
    const checkpoint = checkText(ctx, "A milestone's checkpoint", change.checkpoint, 5, 600);
    db.run("UPDATE milestones SET checkpoint = ? WHERE id = ?", checkpoint, id);
    said.push(`${q(mTitle(db, id))}: its checkpoint is now: ${checkpoint}`);
  }
  if (!said.length) ctx.fail(`Nothing would change in the milestone ${q(was.title)}.`);
  ctx.lines.push(...said);
}
