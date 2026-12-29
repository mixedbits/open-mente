import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { listAssignments, saveWorking } from "../homework/assignments.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { buildBlueprint } from "../session/blueprint.ts";
import { chosenConceptForGoalOnDay } from "../session/chosen-day.ts";
import { applyCourseRows } from "./events.ts";
import { listCourseResources } from "./resources.ts";

let home: string;
let store: Store;
let server: Server;
let base: string;
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "om-course-rows-"));
  await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
  store = new Store(statePath(home));
  server = createGateway({ token: TEST_TOKEN, home, store, streamer: { streamSimple: () => (async function* () {})() } as never });
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const send = async (path: string, body: unknown) => (await fetch(`${base}${path}`, { method: "POST", headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const lesson = (title: string, over = {}) => ({ title, ref: title, description: null, resources: [], pages: null, due: null, ...over });

describe("a course's homework, exams and dates (SC3)", () => {
  it("makes the assignment, splits the unit at the exam with its checkpoint covering all since, and plans back from each date", async () => {
    const goal = store.createGoal({ kind: "course", statement: "Discrete math", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const outline = {
      groups: [
        { title: "Unit 1", lessons: [lesson("Sets", { resources: ["https://course.test/sets.pdf"] }), lesson("Logic")] },
        { title: "Unit 2", lessons: [lesson("Proofs", { due: day(400) }), lesson("Induction")] },
      ],
      homework: [{ title: "Problem set 1", due: day(2), after: 1, description: "1. List the subsets.\n2. Negate it.", resources: ["https://course.test/ps1.pdf"] }],
      exams: [{ title: "Midterm", due: day(1), after: 2 }],
    };
    const { plan } = (await send(`/api/goals/${goal.slug}/plan/outline`, outline)) as { plan: { id: number } };
    await send(`/api/goals/${goal.slug}/plan/${plan.id}/approve`, {});
    const ids = new Map(store.concepts(goal.id).map((c) => [c.title, c.id]));

    // The homework row: an assignment on the lesson before it, with its questions; its file with that lesson's.
    expect(listAssignments(store, goal.id)).toMatchObject([{ title: "Problem set 1", conceptId: ids.get("Logic"), due: day(2), questions: 2 }]);
    // Its due event is linked to the assignment (CAL1), so the calendar shows it once.
    expect(store.db.get<{ assignment_id: number | null }>("SELECT assignment_id FROM external_events WHERE goal_id = ? AND kind = 'due' AND title = 'Problem set 1'", goal.id)!.assignment_id).toBe(listAssignments(store, goal.id)[0]!.id);
    expect(listCourseResources(store, goal.id).filter((r) => r.conceptId === ids.get("Logic")).map((r) => r.address)).toEqual(["https://course.test/ps1.pdf"]);

    // The exam after Proofs splits Unit 2 there; that milestone's checkpoint covers every lesson since the start.
    const milestones = store.milestones(goal.id);
    expect(milestones.map((m) => [m.title, m.conceptIds.length])).toEqual([["Unit 1", 2], ["Unit 2", 1], ["Unit 2 (continued)", 1]]);
    expect(milestones[1]!.covers).toEqual(["Sets", "Logic", "Proofs"].map((t) => ids.get(t)));
    expect(milestones[0]!.covers).toBeUndefined();

    // Each due date and exam ahead with its own fit: three lessons by tomorrow don't fit at 6 hours a week. A
    // lesson's row date is its class day (CAL6), not a due date, so it is kept apart in the plan and not fit as one.
    const current = store.currentPlan(goal.id)!.plan;
    expect(Object.values(current.course!.due)).toEqual([day(400)]);
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM external_events WHERE goal_id = ? AND title = 'Proofs'", goal.id)!.n).toBe(0);
    const fit = current.timeFit;
    expect(fit.events!.map((e) => [e.title, e.kind, e.fit])).toEqual([
      ["Midterm", "exam", "infeasible"],
      ["Problem set 1", "due", "infeasible"],
    ]);
    // The goal has no deadline of its own, and says so still.
    expect(fit.fit).toBe("no_deadline");
    // On its row's date the class is the one offered (CAL6); a learner's chosen day wins over the course's.
    expect(chosenConceptForGoalOnDay(store, goal.id, day(400))?.id).toBe(ids.get("Proofs"));
    store.setChosenDay(ids.get("Proofs")!, { date: day(10) });
    expect(chosenConceptForGoalOnDay(store, goal.id, day(400))).toBeNull();
    expect(chosenConceptForGoalOnDay(store, goal.id, day(10))?.id).toBe(ids.get("Proofs"));
    expect(buildBlueprint(store, goal.id, new Date(Date.now() + 10 * 86_400_000)).focus?.conceptId).toBe(ids.get("Proofs"));
  });

  it("keeps rows of one name apart, and gives two exams at one place the same lessons", async () => {
    const goal = store.createGoal({ kind: "course", statement: "Logic", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const hw = (after: number) => ({ title: "Homework", due: null, after, description: null, resources: [] });
    const outline = { groups: [{ title: "All", lessons: [lesson("Ands"), lesson("Nots"), lesson("Ors")] }], homework: [hw(0), hw(1), hw(2)], exams: [{ title: "Final exam", due: day(30), after: 2 }, { title: "Final project", due: day(40), after: 2 }] };
    const { plan } = (await send(`/api/goals/${goal.slug}/plan/outline`, outline)) as { plan: { id: number } };
    await send(`/api/goals/${goal.slug}/plan/${plan.id}/approve`, {});
    expect(listAssignments(store, goal.id).map((a) => a.lesson).sort()).toEqual(["Ands", "Nots", "Ors"]);
    expect(store.db.all<{ scope: string }>("SELECT scope_concept_ids AS scope FROM external_events WHERE goal_id = ? AND kind = 'exam'", goal.id).map((r) => (JSON.parse(r.scope) as string[]).length)).toEqual([3, 3]);
  });

  it("makes them again when approved again, keeping an assignment that was worked on", () => {
    const goal = store.db.get<{ id: string }>("SELECT id FROM goals WHERE statement = 'Discrete math'")!;
    const plan = store.currentPlan(goal.id)!;
    const [first] = listAssignments(store, goal.id);
    applyCourseRows(store, goal.id, plan.plan);
    const [again] = listAssignments(store, goal.id);
    expect(again!.title).toBe(first!.title);
    saveWorking(store, again!.id, 0, "{}, {1}");
    applyCourseRows(store, goal.id, plan.plan);
    expect(listAssignments(store, goal.id).map((a) => a.id)).toEqual([again!.id]);
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM external_events WHERE goal_id = ?", goal.id)!.n).toBe(2);
  });
  it("offers the first teachable class on a shared course day, and a course day again after a chosen day has passed", async () => {
    const goal = store.createGoal({ kind: "course", statement: "Philosophy", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const outline = {
      groups: [{ title: "All", lessons: [lesson("Plato", { due: day(10) }), lesson("Aristotle", { due: day(10) }), lesson("Kant")] }],
      homework: [],
      exams: [],
    };
    const { plan } = (await send(`/api/goals/${goal.slug}/plan/outline`, outline)) as { plan: { id: number } };
    await send(`/api/goals/${goal.slug}/plan/${plan.id}/approve`, {});
    const ids = new Map(store.concepts(goal.id).map((c) => [c.title, c.id]));
    // The first class on the shared day is already proficient: the second is offered.
    for (let i = 0; i < 4; i++) store.recordEvidence(ids.get("Plato")!, { kind: "problem", score: 1, grader: "deterministic" });
    expect(chosenConceptForGoalOnDay(store, goal.id, day(10))?.id).toBe(ids.get("Aristotle"));
    // Aristotle moved to a day already gone by: the engine lets that choice go, so its course day is offered again.
    store.setChosenDay(ids.get("Aristotle")!, { date: day(-2) });
    expect(chosenConceptForGoalOnDay(store, goal.id, day(10))?.id).toBe(ids.get("Aristotle"));
  });

});
