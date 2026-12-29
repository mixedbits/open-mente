import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { DraftSchema } from "../planner/draft.ts";
import { timeFit } from "../planner/timefit.ts";
import { Store } from "../state/store.ts";
import { applyClassFit, classUndo, conceptHasWork, discardLessonsForConcept, givenGoalFlag, oldLessonsCount, proposeClassFit, undoClassFit } from "./class-fit.ts";
import { sessionView } from "../api/session-view.ts";

let dir: string;
let store: Store;
const now = "2026-01-05T12:00:00.000Z";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "om-class-fit-"));
  store = new Store(join(dir, "state", "openmente.sqlite"), () => new Date(now));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 60 }] });
});
afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

const DRAFT = DraftSchema.parse({
  summary: "Basics first, then functions.",
  capstone: { description: "Write a small text-processing script.", rubric: ["Works", "Readable"] },
  concepts: [
    { key: "vars", title: "Variables", masteryCriteria: "Use ints, strings and lists", estHours: 3, pack: "math" },
    { key: "funcs", title: "Functions", masteryCriteria: "Write functions with parameters", estHours: 3, pack: "math", prereqs: ["vars"] },
    { key: "loops", title: "Loops", masteryCriteria: "Iterate over lists and strings", estHours: 3, pack: "math", prereqs: ["funcs"] },
  ],
  milestones: [{ title: "Python basics", conceptKeys: ["vars", "funcs", "loops"], checkpoint: "Write and test a function" }],
});

function approvedGoal() {
  const g = store.createGoal({ kind: "competence", statement: "Learn Python", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  const tf = timeFit({ studyHours: 10, weeklyHours: 3, deadline: null, profileWeeklyHours: 3 });
  const draft = store.saveDraftPlan(g.id, { draft: DRAFT, timeFit: tf, model: "ollama/test", attempts: 1 });
  store.approvePlan(g.id, draft.id);
  const concepts = store.concepts(g.id);
  return { g, vars: concepts[0]!, funcs: concepts[1]!, loops: concepts[2]! };
}

describe("fitting a lesson's goals to its time (CAL4)", () => {
  it("applies new goals, hours, length and a second class after it, discarding unstarted lessons; undo puts them back", () => {
    const { g, vars, funcs, loops } = approvedGoal();
    const bp = (criteria: string) => ({ focus: { conceptId: vars.id, title: "Variables", masteryCriteria: criteria }, minutes: 45 });
    const active = store.createSession(g.id, "h", bp("Use ints, strings and lists"));
    store.updateSession(active, { status: "active", startedAt: true });
    const ready = store.createSession(g.id, "h", bp("Use ints, strings and lists"));
    store.updateSession(ready, { status: "ready" });
    const parked = store.createSession(g.id, "h", bp("Use ints, strings and lists"), true);
    store.updateSession(parked, { status: "ready" });
    store.db.run("INSERT INTO lesson_queue (id, kind, goal_id, concept_id, position, state, created_at) VALUES ('q1', 'lesson', ?, ?, 1, 'waiting', ?)", g.id, vars.id, now);
    expect(oldLessonsCount(store, g.id, vars.id)).toBe(3); // ready, parked and queued

    const result = applyClassFit(store, now, vars.id, {
      masteryCriteria: "Create and read the basic variable types",
      estHours: 1,
      lessonLength: "short",
      secondClass: { title: "Lists and dictionaries", masteryCriteria: "Use lists and dictionaries", estHours: 2 },
    });
    expect(result.addedConceptId).toBeTruthy();
    expect(result.discarded).toBeGreaterThan(0);
    const after = store.concepts(g.id);
    const v = after.find((c) => c.id === vars.id)!;
    expect(v.masteryCriteria).toBe("Create and read the basic variable types");
    expect(v.estHours).toBe(1);
    expect(v.lessonLength).toBe("short");
    // New class sits after Variables in its milestone; the rest keep their order.
    expect(after.map((c) => c.title)).toEqual(["Variables", "Lists and dictionaries", "Functions", "Loops"]);
    expect(store.milestones(g.id).flatMap((m) => m.conceptIds)).toEqual([vars.id, result.addedConceptId, funcs.id, loops.id]);
    // The started lesson stays; unstarted, parked and queued old lessons go.
    expect(store.session(active).status).toBe("active");
    expect(store.session(ready).status).toBe("discarded");
    expect(store.session(parked).status).toBe("discarded");
    expect(store.lessonQueue().some((q) => q.conceptId === vars.id)).toBe(false);
    expect(classUndo(store, vars.id)?.addedConceptId).toBe(result.addedConceptId);

    // An unstarted lesson made for the added class goes with it on undo.
    const addedLesson = store.createSession(g.id, "h", { focus: { conceptId: result.addedConceptId!, title: "Lists and dictionaries", masteryCriteria: "Use lists and dictionaries" }, minutes: 45 });
    store.updateSession(addedLesson, { status: "ready" });
    store.db.run("INSERT INTO lesson_queue (id, kind, goal_id, concept_id, position, state, created_at) VALUES ('q2', 'lesson', ?, ?, 2, 'waiting', ?)", g.id, result.addedConceptId!, now);
    const undid = undoClassFit(store, now, vars.id);
    expect(undid.removedAdded).toBe(true);
    expect(store.session(addedLesson).status).toBe("discarded");
    expect(store.lessonQueue().some((q) => q.id === "q2")).toBe(false);
    const back = store.concepts(g.id);
    expect(back.map((c) => c.title)).toEqual(["Variables", "Functions", "Loops"]);
    expect(back.find((c) => c.id === vars.id)).toMatchObject({ masteryCriteria: "Use ints, strings and lists", estHours: 3, lessonLength: null });
    expect(classUndo(store, vars.id)).toBeNull();
  });

  it("undoes back to hours not set, and says when an old lesson's goals changed", () => {
    const { g, vars } = approvedGoal();
    store.db.run("UPDATE concepts SET est_hours = NULL WHERE id = ?", vars.id);
    const session = store.createSession(g.id, "h", { focus: { conceptId: vars.id, title: "Variables", masteryCriteria: "Use ints, strings and lists" }, minutes: 45 });
    store.updateSession(session, { status: "ready" });
    expect(sessionView(store, store.session(session), true).goalsChanged).toBe(false);
    applyClassFit(store, now, vars.id, { masteryCriteria: "Use ints, strings and lists", estHours: 1, lessonLength: null });
    expect(store.concepts(g.id).find((c) => c.id === vars.id)!.estHours).toBe(1);
    undoClassFit(store, now, vars.id);
    expect(store.concepts(g.id).find((c) => c.id === vars.id)!.estHours).toBeNull();
    // A lesson started or studied keeps its text; its goals changed since.
    applyClassFit(store, now, vars.id, { masteryCriteria: "Use the basic variable types", estHours: 1, lessonLength: null });
    expect(sessionView(store, store.session(session), true).goalsChanged).toBe(true);
    undoClassFit(store, now, vars.id);
    expect(store.concepts(g.id).find((c) => c.id === vars.id)).toMatchObject({ masteryCriteria: "Use ints, strings and lists", estHours: null });
    expect(sessionView(store, store.session(session), true).goalsChanged).toBe(false);
    // The plan's draft follows the cleared hours (the scheduler's default of 1 h), not the old value.
    expect(store.currentPlan(g.id)?.plan.draft.concepts.find((c) => c.title === "Variables")?.estHours).toBe(1);
  });

  it("keeps a class added by a fit when work has been done on it", () => {
    const { g, vars } = approvedGoal();
    const result = applyClassFit(store, now, vars.id, {
      masteryCriteria: "Use ints and strings",
      estHours: 1,
      lessonLength: null,
      secondClass: { title: "Lists", masteryCriteria: "Use lists", estHours: 1 },
    });
    store.recordEvidence(result.addedConceptId!, { kind: "problem", score: 1, grader: "deterministic" });
    expect(conceptHasWork(store, result.addedConceptId!)).toBe(true);
    const undid = undoClassFit(store, now, vars.id);
    expect(undid.removedAdded).toBe(false);
    expect(undid.keptAdded).toBe(true);
    expect(store.concepts(g.id).some((c) => c.id === result.addedConceptId)).toBe(true);
    expect(store.concepts(g.id).find((c) => c.id === vars.id)!.masteryCriteria).toBe("Use ints, strings and lists");
  });

  it("flags given goals from a course, a syllabus, or an exam that covers the lesson", () => {
    const { g, vars } = approvedGoal();
    expect(givenGoalFlag(store, g.id, vars.id)).toBeNull();
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'exam', 'Midterm', '2026-02-01', ?)", g.id, JSON.stringify([vars.id]));
    expect(givenGoalFlag(store, g.id, vars.id)).toContain("Midterm");
    store.db.run("UPDATE goals SET kind = 'course' WHERE id = ?", g.id);
    expect(givenGoalFlag(store, g.id, vars.id)).toContain("course or exam");
  });

  it("asks the tutor for goals that fit the hours and checks the reply", async () => {
    const { vars } = approvedGoal();
    let seen = "";
    const streamer: Streamer = {
      streamSimple: (_m, ctx) =>
        (async function* (): AsyncGenerator<StreamEvent> {
          seen = JSON.stringify(ctx.messages);
          yield { type: "text_delta", delta: JSON.stringify({ masteryCriteria: "Use variables for one hour", estHours: 1, leftOut: "Functions and loops", secondClass: { title: "Loops", masteryCriteria: "Write simple loops", estHours: 2 } }) };
          yield { type: "done", reason: "stop" };
        })(),
    };
    const r = await proposeClassFit({ streamer, config: ConfigSchema.parse({ models: { primary: "ollama/test" } }) }, store, vars.id, 1);
    expect(seen).toContain("Variables");
    expect(r.model).toBeTruthy();
    expect(r.proposal).toMatchObject({ masteryCriteria: "Use variables for one hour", estHours: 1, leftOut: "Functions and loops" });
    expect(r.proposal.secondClass?.title).toBe("Loops (2)"); // a title already in the roadmap is made unique
  });

  it("discardLessonsForConcept removes queued and parked lessons only for that concept", () => {
    const { g, vars, funcs } = approvedGoal();
    store.db.run("INSERT INTO lesson_queue (id, kind, goal_id, concept_id, position, state, created_at) VALUES ('q1', 'lesson', ?, ?, 1, 'waiting', ?)", g.id, vars.id, now);
    store.db.run("INSERT INTO lesson_queue (id, kind, goal_id, concept_id, position, state, created_at) VALUES ('q2', 'lesson', ?, ?, 2, 'waiting', ?)", g.id, funcs.id, now);
    const parked = store.createSession(g.id, "h", { focus: { conceptId: vars.id, title: "Variables", masteryCriteria: "Use ints, strings and lists" }, minutes: 45 }, true);
    store.updateSession(parked, { status: "ready" });
    expect(discardLessonsForConcept(store, g.id, vars.id)).toBe(1);
    expect(store.session(parked).status).toBe("discarded");
    expect(store.lessonQueue().map((q) => q.conceptId)).toEqual([funcs.id]);
  });
});
