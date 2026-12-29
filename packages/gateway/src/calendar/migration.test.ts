import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addAssignment } from "../homework/assignments.ts";
import { MIGRATIONS } from "../state/migrations.ts";
import { Store } from "../state/store.ts";

let dir: string;
let path: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "om-calendar-migration-"));
  path = join(dir, "state", "openmente.sqlite");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("migration: course homework events link to their assignments (CAL1)", () => {
  it("pairs duplicate titles one to one by scope, and leaves a due row that isn't homework alone", () => {
    let store = new Store(path);
    store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [] });
    const g = store.createGoal({ kind: "course", statement: "Biology", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const c1 = store.addConcept(g.id, { title: "Cells", pack: "general", masteryCriteria: "Explain cells", estHours: 1 });
    const c2 = store.addConcept(g.id, { title: "Genes", pack: "general", masteryCriteria: "Explain genes", estHours: 1 });
    const a1 = addAssignment(store, g.id, { title: "Homework", due: "2026-02-02", conceptId: c1, material: "1. One." });
    const a2 = addAssignment(store, g.id, { title: "Homework", due: "2026-02-08", conceptId: c2, material: "2. Two." });
    // A homework whose title is also the lesson's title still links to its assignment.
    const c3 = store.addConcept(g.id, { title: "Homework", pack: "general", masteryCriteria: "Explain homework", estHours: 1 });
    const a3 = addAssignment(store, g.id, { title: "Homework", due: "2026-02-15", conceptId: c3, material: "3. Three." });
    // Homework with no due date has no event: it must not take the lesson's due event.
    addAssignment(store, g.id, { title: "Homework", due: null, conceptId: c3, material: "4. Four." });
    // Homework whose due date was cleared before upgrading still has its old event, which must stay linked (and hidden).
    const c4 = store.addConcept(g.id, { title: "Bonds", pack: "general", masteryCriteria: "Explain bonds", estHours: 1 });
    const a5 = addAssignment(store, g.id, { title: "Problem set 1", due: "2026-02-20", conceptId: c4, material: "5. Five." });
    store.db.run("UPDATE assignments SET due = NULL, updated_at = '2026-02-05T00:00:00.000Z', created_at = '2026-02-01T00:00:00.000Z' WHERE id = ?", a5.id);
    store.db.run("UPDATE assignments SET from_course = 1");
    // The learner edited a2's due date before upgrading: the old event keeps the old date and still links by title and lesson.
    store.db.run("UPDATE assignments SET due = '2026-02-10' WHERE id = ?", a2.id);
    // A course row due before the homework events, sharing their title and date, is not homework.
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'due', 'Homework', '2026-02-02', ?)", g.id, JSON.stringify([c1]));
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'due', 'Problem set 1', '2026-02-20', ?)", g.id, JSON.stringify([c4]));
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'due', 'Homework', '2026-02-02', ?)", g.id, JSON.stringify([c1]));
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'due', 'Homework', '2026-02-08', ?)", g.id, JSON.stringify([c2]));
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'due', 'Homework', '2026-02-15', ?)", g.id, JSON.stringify([c3]));
    store.close();

    // Put the database back to the schema just before this migration, as an upgraded app would find it.
    const raw = new DatabaseSync(path);
    raw.exec("DROP INDEX external_events_by_assignment; ALTER TABLE external_events DROP COLUMN assignment_id; DROP TABLE chosen_class_days; DROP TABLE calendar_class_undos; ALTER TABLE lesson_queue DROP COLUMN auto; ALTER TABLE lesson_queue DROP COLUMN attempts; ALTER TABLE lesson_queue DROP COLUMN ahead_rebuilt; ALTER TABLE lesson_queue DROP COLUMN explicit;");
    raw.exec(`PRAGMA user_version = ${MIGRATIONS.length - 5}`);
    raw.close();

    store = new Store(path);
    const events = store.db.all<{ id: number; title: string; at: string; assignment_id: number | null }>(
      "SELECT id, title, at, assignment_id FROM external_events ORDER BY id",
    );
    expect(events.map((e) => e.assignment_id)).toEqual([null, a5.id, a1.id, a2.id, a3.id]);
    store.close();
  });
});

describe("migration: a course lesson's date is its class day, not a due date (CAL6)", () => {
  it("removes the old lesson due events and keeps homework's", async () => {
    let store = new Store(path);
    store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [] });
    const g = store.createGoal({ kind: "course", statement: "Biology", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const c = store.addConcept(g.id, { title: "Cells", pack: "general", masteryCriteria: "Explain cells", estHours: 1 });
    store.db.run(
      "INSERT INTO plans (goal_id, status, body, created_at, approved_at) VALUES (?, 'approved', ?, ?, ?)",
      g.id,
      JSON.stringify({ madeFrom: "csv", course: { due: { k1: "2026-02-01" } }, draft: { concepts: [{ key: "k1", title: "Cells" }] } }),
      "2026-01-01T00:00:00.000Z",
      "2026-01-01T00:00:00.000Z",
    );
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'due', 'Cells', '2026-02-01', ?)", g.id, JSON.stringify([c]));
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'due', 'Problem set 1', '2026-02-08', ?)", g.id, JSON.stringify([c]));
    store.close();

    const raw = new DatabaseSync(path);
    raw.exec("ALTER TABLE lesson_queue DROP COLUMN auto; ALTER TABLE lesson_queue DROP COLUMN attempts; ALTER TABLE lesson_queue DROP COLUMN ahead_rebuilt; ALTER TABLE lesson_queue DROP COLUMN explicit;");
    raw.exec(`PRAGMA user_version = ${MIGRATIONS.length - 2}`);
    raw.close();

    store = new Store(path);
    expect(store.db.all<{ title: string }>("SELECT title FROM external_events WHERE goal_id = ? ORDER BY title", g.id)).toEqual([{ title: "Problem set 1" }]);
    // The date is still in the plan for the calendar to read.
    expect(store.db.get<{ body: string }>("SELECT body FROM plans WHERE goal_id = ?", g.id)!.body).toContain("2026-02-01");
    store.close();
  });
});
