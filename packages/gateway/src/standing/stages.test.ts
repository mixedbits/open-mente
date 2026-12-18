import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { createGateway, listen } from "../server.ts";
import { audienceFor } from "../session/teachback.ts";
import { statePath } from "../state/db.ts";
import { MIGRATIONS } from "../state/migrations.ts";
import { ALL_GRADES, Store, type Grade } from "../state/store.ts";
import { writeStandingFile } from "../workspace/write.ts";
import { StandingExams } from "./exams.ts";
import { Fields, type PrepareState } from "./fields.ts";
import { LADDERS, ladderStart, type LadderId } from "./ladders.ts";
import { createNextRungGoal, gap } from "./next.ts";
import { fieldText, renderStanding } from "./text.ts";
import { tutorBrief } from "./transcript.ts";
import { standingView } from "./view.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

/** Where a learner's ladder starts (SN4, D132), and that everything that uses the level agrees on it. */

let home: string;
let store: Store;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-stages-"));
  store = new Store(statePath(home));
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

const ELEMENTARY = 0;
const MIDDLE = 1;
const HIGH_SCHOOL = 2;
const GRADE_CHOICES: (Grade | null)[] = [...ALL_GRADES, null];
const YOUNG: Grade[] = ["K", "1", "2", "3", "4", "5", "6", "7", "8"];
const PER_RUNG = 3;

const config = ConfigSchema.parse({ models: { primary: "ollama/test" } });
const resolve = async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" });
const noModel: Streamer = { streamSimple: () => { throw new Error("no model call expected"); } };

function learner(grade: Grade | null, name = "Maya") {
  return store.addLearner({ name, language: "en", timezone: "UTC", slots: [], grade });
}
function setGrade(grade: Grade | null) {
  const l = store.currentLearner()!;
  store.updateLearner(l.id, { name: l.name, language: l.language, timezone: l.timezone, slots: [], grade });
}

/** A subfield whose syllabus is written from `lowest` up, three entries a rung. */
function subfield(ladderId: LadderId = "academic", lowest = 0) {
  store.db.run("INSERT INTO subfields (id, field, name, ladder, created_at) VALUES ('prob', 'Mathematics', 'Probability', ?, '2026-12-01')", ladderId);
  writeRungs(lowest, LADDERS[ladderId].rungs.length);
}
function writeRungs(from: number, until: number) {
  for (let rung = from; rung < until; rung++) {
    store.db.run("INSERT INTO rungs (subfield_id, rung, capability) VALUES ('prob', ?, ?)", rung, `Can do what rung ${rung} asks.`);
    for (let p = 0; p < PER_RUNG; p++) store.db.run("INSERT INTO syllabus_entries (subfield_id, rung, position, text) VALUES ('prob', ?, ?, ?)", rung, p, `Entry ${rung}.${p}`);
  }
}

function newGoal() {
  return store.createGoal({ kind: "competence", statement: "Learn probability", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
}

/** The learner being shown gets a goal with one concept for each entry of the rungs, proficient by graded work. */
function work(...rungs: number[]) {
  const goal = newGoal();
  const from = ladderStart("academic", store.currentLearner()!.grade);
  const ids = rungs.flatMap((rung) =>
    store.db.all<{ id: number; text: string }>("SELECT id, text FROM syllabus_entries WHERE rung = ?", rung).map((e) => {
      const id = store.addConcept(goal.id, { title: `Concept for ${e.text}`, pack: "general", kind: "skill", masteryCriteria: "Can do it" });
      store.db.run("UPDATE concepts SET subfield_id = 'prob', syllabus_mapped_at = '2026-12-01', syllabus_mapped_from = ? WHERE id = ?", from, id);
      store.db.run("INSERT INTO syllabus_matches (entry_id, concept_id, coverage) VALUES (?, ?, 'full')", e.id, id);
      for (let k = 0; k < 3; k++) store.recordEvidence(id, { kind: "practice", score: 1, grader: "deterministic" });
      return id;
    }),
  );
  return { goal, ids };
}
/** One concept in the subfield, with no work and no match. */
function untouched() {
  const goal = newGoal();
  const id = store.addConcept(goal.id, { title: "Chance", pack: "math", masteryCriteria: "Can do it" });
  store.db.run("UPDATE concepts SET subfield_id = 'prob', syllabus_mapped_at = '2026-12-01', syllabus_mapped_from = 0 WHERE id = ?", id);
  return { goal, ids: [id] };
}

const shown = (now = new Date()) => standingView(store, now)[0]!.subfields[0]!;
const exams = () => new StandingExams({ store, streamer: noModel, resolve });
const brief = (w: { goal: { id: string }; ids: string[] }) => tutorBrief(store, store.getGoal(w.goal.id), w.ids[0]!)!;
const standingFile = () => renderStanding(standingView(store));

describe("where a ladder starts", () => {
  it("is the learner's school stage on the academic ladder, and the first rung on every other", () => {
    for (const grade of GRADE_CHOICES) {
      const n = grade === "K" ? 0 : Number(grade ?? NaN);
      const expected = n <= 5 ? ELEMENTARY : n <= 8 ? MIDDLE : HIGH_SCHOOL;
      expect(ladderStart("academic", grade), `academic, ${grade}`).toBe(expected);
      for (const id of Object.keys(LADDERS).filter((l) => l !== "academic")) expect(ladderStart(id, grade), `${id}, ${grade}`).toBe(0);
    }
  });

  it.each(GRADE_CHOICES)("grade %s, every ladder: no work is no rung, work on the first rung earns it", (grade) => {
    for (const id of Object.keys(LADDERS) as LadderId[]) {
      store.db.run("DELETE FROM goals");
      store.db.run("DELETE FROM subfields");
      learner(grade);
      subfield(id);
      const start = ladderStart(id, grade);
      const none = untouched();
      expect(shown().rungs![0]!.rung, id).toBe(start);
      expect(shown().standing, id).toMatchObject({ held: -1, rusty: false, ahead: null, unwritten: null, next: { rung: start, entriesLeft: PER_RUNG } });
      expect(gap(shown())).toMatchObject({ rung: start, needed: PER_RUNG });
      expect(exams().ready(shown()).rung).toBeNull();
      expect(brief(none)).toContain(`first rung: ${LADDERS[id].rungs[start]!.name}`);
      expect(audienceFor(store, none.ids[0]!).label).toBe("a curious friend who hasn't studied this");

      work(start);
      expect(shown().standing, id).toMatchObject({ held: start, rusty: false, ahead: null, next: { rung: start + 1 } });
      expect(exams().ready(shown())).toMatchObject({ rung: start, name: LADDERS[id].rungs[start]!.name });
    }
  });
});

describe("grade 9 and up, past school, and no grade: as before", () => {
  it.each(["9", "10", "11", "12", "college", "graduate", "adult", null] as const)("%s never sees a rung below high school", (grade) => {
    learner(grade);
    for (const lowest of [ELEMENTARY, HIGH_SCHOOL]) {
      store.db.run("DELETE FROM goals");
      store.db.run("DELETE FROM subfields");
      subfield("academic", lowest); // with the lower rungs written for someone else, and without
      const w = work(HIGH_SCHOOL);
      const s = shown();
      expect(s.rungs!.map((r) => r.rung)).toEqual([2, 3, 4, 5, 6, 7]);
      expect(s.standing).toMatchObject({ held: HIGH_SCHOOL, next: { name: "Advanced high school", entriesLeft: PER_RUNG }, ahead: null, unwritten: null });
      expect(gap(s)!.entries.map((e) => e.rungName)).toEqual(Array(PER_RUNG).fill("Advanced high school"));
      expect(exams().questions(s)).toBe(PER_RUNG);
      expect(createNextRungGoal(store, "prob")).toMatchObject({ statement: "Reach advanced high school level in Probability", targetLevel: "working" });
      const said = brief(w) + standingFile();
      expect(said).toContain("High school level in Probability");
      expect(said).not.toMatch(/elementary|middle[ -]school/i);
      expect(new Fields({ store, streamer: noModel, config: async () => config }).pending()).toEqual({ untagged: 0, noSyllabus: 0, unmapped: 0 });
    }
  });
});

describe("kindergarten to grade 8", () => {
  it.each(YOUNG)("grade %s with no rung is never spoken to as a high-school student", (grade) => {
    learner(grade);
    subfield();
    const b = brief(untouched());
    expect(b).toContain("a young school student who is new to Probability, not as to a high-school student");
    expect(b).not.toContain("toward High school");
    expect(b).not.toMatch(/someone at that level/);
  });

  it.each(["6", "7", "8"] as const)("grade %s: high-school work alone reads as ahead, and is held once middle school is met", async (grade) => {
    learner(grade);
    subfield();
    const w = work(HIGH_SCHOOL);
    let s = shown();
    expect(s.standing).toMatchObject({ held: -1, ahead: "High school", next: { name: "Middle school", entriesLeft: PER_RUNG } });
    const t = fieldText(standingView(store)[0]!)!;
    expect(t.headline).toBe("Mathematician — ahead in Probability.");
    expect(t.summary).toBe("Ahead in Probability.");
    expect(brief(w)).toContain("They are ahead in Probability");
    expect(brief(w)).toContain("don't speak to them as to someone at the High school level");
    expect(audienceFor(store, w.ids[0]!).label).toBe("a curious friend who hasn't studied this");
    expect(exams().ready(s).rung).toBeNull();
    expect(gap(s)!.entries.map((e) => e.rungName)).toEqual(Array(PER_RUNG).fill("Middle school"));
    expect(createNextRungGoal(store, "prob")).toMatchObject({ statement: "Reach middle school level in Probability", targetLevel: "familiar", selfEstimateNote: "Not on the ladder in Probability yet, but ahead: the High school syllabus is met." });
    await writeStandingFile(store, home);
    expect(await readFile(join(home, "workspace", "STANDING.md"), "utf8")).toContain("ahead in Probability");

    work(MIDDLE);
    s = shown();
    expect(s.standing).toMatchObject({ held: HIGH_SCHOOL, ahead: null, rusty: false });
    expect(exams().ready(s)).toMatchObject({ rung: HIGH_SCHOOL });
    expect(brief(w)).toContain("high school level");
    expect(audienceFor(store, w.ids[0]!).label).toBe("a middle-school student");
  });

  it("grade 3 starts at elementary school, and middle-school work is ahead of it", () => {
    learner("3");
    subfield();
    const w = work(MIDDLE);
    expect(shown().standing).toMatchObject({ held: -1, ahead: "Middle school", next: { name: "Elementary school" } });
    work(ELEMENTARY);
    expect(shown().standing).toMatchObject({ held: MIDDLE, ahead: null });
    expect(audienceFor(store, w.ids[0]!).label).toBe("an elementary-school student");
    expect(standingFile()).toContain("Middle school level in Probability");
  });

  it("the learner's own grade counts, not a goal's", () => {
    learner("4");
    subfield();
    const w = untouched();
    store.updateGoal(w.goal.id, { grade: "10" });
    expect(shown().start).toBe(ELEMENTARY);
    expect(brief(w)).toContain("first rung: Elementary school");
  });

  it("says so while the rungs of their stage aren't written", () => {
    learner("7");
    subfield("academic", HIGH_SCHOOL);
    work(HIGH_SCHOOL);
    expect(shown().standing).toMatchObject({ held: -1, ahead: "High school", next: null, unwritten: "Middle school" });
    expect(gap(shown())).toBeNull();
    expect(standingFile()).toContain("The Middle school topics aren't written yet.");
    expect(() => createNextRungGoal(store, "prob")).toThrow(/aren't written yet/);
  });
});

describe("a grade that changes", () => {
  it("moved up: what was earned is kept, and the next rung is where the ladder now starts", () => {
    learner("8");
    subfield();
    const w = work(MIDDLE);
    expect(shown().standing).toMatchObject({ held: MIDDLE });
    setGrade("9");
    const s = shown();
    expect(s.rungs!.map((r) => r.rung)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(s.standing).toMatchObject({ held: MIDDLE, rusty: false, next: { name: "High school", entriesLeft: PER_RUNG } });
    expect(brief(w)).toMatch(/middle school level .*\n.*toward High school/);
    // From high school on, middle school no longer counts: faded, it doesn't hold the next rung back.
    store.db.run("DELETE FROM evidence");
    expect(shown().standing).toMatchObject({ held: MIDDLE, rusty: true });
    work(HIGH_SCHOOL);
    expect(shown().standing).toMatchObject({ held: HIGH_SCHOOL, rusty: false, next: { entriesLeft: PER_RUNG } });
    expect(exams().questions(shown())).toBe(PER_RUNG);
  });

  it("the headline names the rung even when the first subfield's list doesn't have it", () => {
    subfield();
    learner("8");
    work(MIDDLE);
    const held = shown();
    const higher = { ...held, name: "Algebra", rungs: held.rungs!.filter((r) => r.rung >= HIGH_SCHOOL), standing: { ...held.standing!, held: HIGH_SCHOOL } };
    const text = fieldText({ field: "Mathematics", subfields: [higher, { ...held, name: "Geometry" }, held] })!;
    expect(text.headline).toBe("Mathematician — middle school level (Algebra, Geometry, Probability).");
  });

  it("moved up two stages: the next rung is high school, not the stage skipped", () => {
    learner("5");
    subfield();
    const w = work(ELEMENTARY);
    expect(shown().standing).toMatchObject({ held: ELEMENTARY });
    setGrade("10");
    expect(shown().rungs!.map((r) => r.rung)).toEqual([0, 2, 3, 4, 5, 6, 7]);
    expect(shown().standing).toMatchObject({ held: ELEMENTARY, rusty: false, next: { name: "High school" } });
    expect(brief(w)).toContain("toward High school");
  });

  it("set late or moved down: a rung earned from a higher start is set aside, and is back when the grade is", () => {
    learner(null);
    subfield();
    const w = work(HIGH_SCHOOL);
    expect(shown().standing).toMatchObject({ held: HIGH_SCHOOL });
    store.db.run("UPDATE standing SET examined_rung = held_rung");
    setGrade("7");
    expect(shown().standing).toMatchObject({ held: -1, examined: null, rusty: false, ahead: "High school", next: { name: "Middle school" } });
    expect(brief(w)).not.toMatch(/Their standing in Probability: high-school/);
    setGrade("12");
    expect(shown().standing).toMatchObject({ held: HIGH_SCHOOL, examined: HIGH_SCHOOL, rusty: false });
  });

  it("set late: the rung counts once the stage below it is met, and then stays when that fades", () => {
    learner(null);
    subfield();
    work(HIGH_SCHOOL);
    expect(shown().standing).toMatchObject({ held: HIGH_SCHOOL });
    setGrade("7");
    expect(shown().standing).toMatchObject({ held: -1 });
    work(MIDDLE);
    expect(shown().standing).toMatchObject({ held: HIGH_SCHOOL, rusty: false });
    const later = new Date(Date.now() + 90 * 86_400_000);
    expect(shown(later).standing).toMatchObject({ held: HIGH_SCHOOL, rusty: true });
  });

  it("a grade cleared for a moment gives no rung", () => {
    learner("8");
    subfield();
    work(HIGH_SCHOOL);
    expect(shown().standing).toMatchObject({ held: -1 });
    setGrade(null);
    expect(shown().standing).toMatchObject({ held: HIGH_SCHOOL });
    setGrade("8");
    expect(shown().standing).toMatchObject({ held: -1, ahead: "High school" });
  });
});

/** Writes the syllabus it is asked for, and matches every concept to the first entry listed. */
function model() {
  const calls: { kind: "sort" | "syllabus" | "match"; user: string }[] = [];
  const streamer: Streamer = {
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const system = c.systemPrompt ?? "";
        const user = String(c.messages[0]!.content);
        const concepts = (user.split("Concepts:")[1]?.match(/^\d+\. /gm) ?? []).map((_, i) => i + 1);
        let answer: unknown;
        if (system.includes("sort a learner's study concepts")) {
          calls.push({ kind: "sort", user });
          answer = { concepts: concepts.map((i) => ({ i, field: "Mathematics", subfield: "Probability" })) };
        } else if (system.includes("rung syllabi")) {
          calls.push({ kind: "syllabus", user });
          const n = Number(/Write (\d+) rungs/.exec(user)![1]);
          answer = { rungs: Array.from({ length: n }, (_, i) => ({ rung: i + 1, capability: "Can do what it asks", entries: [`New entry ${i + 1}a`, `New entry ${i + 1}b`] })) };
        } else {
          calls.push({ kind: "match", user });
          answer = { matches: concepts.map((i) => ({ concept: i, full: [1] })) };
        }
        yield { type: "text_delta", delta: "```json\n" + JSON.stringify(answer) + "\n```" };
        yield { type: "done", reason: "stop" };
      })(),
  };
  const fields = new Fields({ store, streamer, config: async () => config, resolve });
  return { streamer, calls, fields, kinds: () => calls.map((c) => c.kind) };
}
const writtenRungs = () => store.db.all<{ rung: number }>("SELECT rung FROM rungs ORDER BY rung").map((r) => r.rung);

describe("the new rungs' syllabi", () => {
  it("are left out of a new subfield until a learner needs them", async () => {
    learner(null, "Ada");
    store.addConcept(newGoal().id, { title: "Chance", pack: "math", masteryCriteria: "Can do it" });
    const m = model();
    await m.fields.prepare();
    expect(writtenRungs()).toEqual([2, 3, 4, 5, 6, 7]);
    const before = store.db.all("SELECT * FROM syllabus_entries ORDER BY id");

    // A grade-7 learner's new goal in the same subfield: middle school is written for it, and nothing lower.
    learner("7");
    store.addConcept(newGoal().id, { title: "Dice", pack: "math", masteryCriteria: "Can do it" });
    m.calls.length = 0;
    await m.fields.prepare();
    expect(m.kinds()).toEqual(["sort", "syllabus", "match"]);
    expect(m.calls[1]!.user).toContain("1. Middle school");
    expect(m.calls[1]!.user).toContain("New entry 1a"); // what high school already lists
    expect(m.calls[1]!.user).not.toContain("Elementary school");
    expect(m.calls[2]!.user).toContain("[Middle school]");
    expect(writtenRungs()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(store.db.all("SELECT * FROM syllabus_entries WHERE rung >= 2 ORDER BY id")).toEqual(before);
  });

  it("are written in one go for a new subfield of a grade-3 learner", async () => {
    learner("3");
    store.addConcept(newGoal().id, { title: "Chance", pack: "math", masteryCriteria: "Can do it" });
    const m = model();
    await m.fields.prepare();
    expect(m.kinds()).toEqual(["sort", "syllabus", "match"]);
    expect(writtenRungs()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("for subfields studied before: wait for Set up all, with their cost, and keep the matches there are", async () => {
    learner("7");
    subfield("academic", HIGH_SCHOOL);
    const w = work(HIGH_SCHOOL);
    store.db.run("UPDATE concepts SET syllabus_mapped_from = 2");
    const matches = () => store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM syllabus_matches m JOIN syllabus_entries e ON e.id = m.entry_id WHERE e.rung = 2")!.n;
    const m = model();
    expect(m.fields.pending()).toEqual({ untagged: 0, noSyllabus: 1, unmapped: w.ids.length });
    expect([...m.fields.toSetUp()]).toEqual([["prob", 2]]); // its topics written, its concepts matched

    await m.fields.prepare(); // a run after some roadmap was approved: nobody was shown this cost
    expect(m.calls).toEqual([]);

    await saveConfig(config, home);
    const server: Server = createGateway({ token: TEST_TOKEN, home, store, streamer: m.streamer, fields: m.fields });
    try {
      const base = `http://127.0.0.1:${await listen(server, 0)}`;
      const page = (await (await fetch(`${base}/api/standing`)).json()) as { estimates: { setUpAll: unknown; setUp: Record<string, unknown> }; toSetUp: string[] };
      expect(page.estimates.setUpAll).not.toBeNull();
      expect(Object.keys(page.estimates.setUp)).toEqual(["prob"]);
      expect(page.toSetUp).toEqual(["prob"]);
      await fetch(`${base}/api/standing/prepare`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      await m.fields.prepare(); // joins that run
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
    expect(m.fields.state.error).toBeNull();
    expect(m.kinds()).toEqual(["syllabus", "match"]);
    expect(m.calls[1]!.user).not.toContain("[High school]"); // matched to the new entries only
    expect(matches()).toBe(PER_RUNG);
    expect(m.fields.pending()).toEqual({ untagged: 0, noSyllabus: 0, unmapped: 0 });
    expect(store.db.get("SELECT COUNT(*) AS n FROM concepts WHERE placed_at IS NOT NULL")).toEqual({ n: 0 });
  });

  it("a lower grade asks for what is missing: only the matching when a sibling's are written", () => {
    learner("9");
    subfield();
    work(HIGH_SCHOOL);
    const { fields } = model();
    expect(fields.pending()).toEqual({ untagged: 0, noSyllabus: 0, unmapped: 0 });
    setGrade("7");
    expect(fields.pending()).toEqual({ untagged: 0, noSyllabus: 0, unmapped: PER_RUNG });
  });
});

describe("setting up one subject at a time (SN7)", () => {
  /** Three subjects of a grade-7 learner, each with a concept and nothing written. */
  function threeSubjects() {
    learner("7");
    const goal = newGoal();
    for (const name of ["Algebra", "Geometry", "Statistics"]) {
      store.db.run("INSERT INTO subfields (id, field, name, ladder, created_at) VALUES (?, 'Mathematics', ?, 'academic', ?)", name.toLowerCase(), name, `2026-12-0${name.length}`);
      const id = store.addConcept(goal.id, { title: `${name} concept`, pack: "math", masteryCriteria: "Can do it" });
      store.db.run("UPDATE concepts SET subfield_id = ? WHERE id = ?", name.toLowerCase(), id);
    }
    return store.currentLearner()!.id;
  }
  const written = () => store.db.all<{ id: string }>("SELECT DISTINCT subfield_id AS id FROM rungs ORDER BY 1").map((r) => r.id);

  it("does that one and nothing else, not even concepts that are in no subject", async () => {
    const me = threeSubjects();
    store.addConcept(newGoal().id, { title: "Not placed", pack: "math", masteryCriteria: "Can do it" });
    const m = model();
    expect(Object.fromEntries(m.fields.toSetUp())).toEqual({ algebra: 2, geometry: 2, statistics: 2 });
    await m.fields.prepare(me, "geometry");
    expect(m.kinds()).toEqual(["syllabus", "match"]);
    expect(written()).toEqual(["geometry"]);
    expect([...m.fields.toSetUp().keys()].sort()).toEqual(["algebra", "statistics"]);
  });

  it("says what it is doing, what waits and how far it is, and takes another during a run", async () => {
    const me = threeSubjects();
    const m = model();
    const seen: string[] = [];
    const streamer: Streamer = {
      streamSimple: (...args) => {
        const { now, waiting, done, total } = fields.state;
        seen.push(`${now!.name}: ${now!.step}, ${done} of ${total}, waiting: ${waiting.join(" ")}`);
        return m.streamer.streamSimple(...args);
      },
    };
    const fields = new Fields({ store, streamer, config: async () => config, resolve });
    const run = fields.prepare(me, "statistics");
    void fields.prepare(me, "algebra");
    void fields.prepare(me, "algebra"); // pressed twice: done once
    expect(fields.state).toMatchObject({ running: true, waiting: ["statistics", "algebra"], done: 0, total: 2 });
    await run;
    expect(seen).toEqual(["Statistics: writing, 0 of 2, waiting: algebra", "Statistics: matching, 0 of 2, waiting: algebra", "Algebra: writing, 1 of 2, waiting: ", "Algebra: matching, 1 of 2, waiting: "]);
    expect(fields.state).toMatchObject({ running: false, now: null, waiting: [], error: null });
    seen.length = 0;
    await fields.prepare(me);
    expect(seen[0]).toBe("Geometry: writing, 0 of 1, waiting: ");
  });

  /** A model that gives unusable answers to prompts with any of these words; `meanwhile` runs before each answer. */
  function badAbout(words: string[], meanwhile: (prompt: string) => void = () => {}) {
    const m = model();
    const bad = new Set(words);
    let calls = 0;
    const streamer: Streamer = {
      streamSimple: (model_, context, options) => {
        calls++;
        const prompt = String(context.messages[0]!.content);
        meanwhile(prompt);
        if (![...bad].some((w) => prompt.includes(w))) return m.streamer.streamSimple(model_, context, options);
        return (async function* (): AsyncGenerator<StreamEvent> {
          yield { type: "text_delta", delta: "Sorry, no." };
          yield { type: "done", reason: "stop" };
        })();
      },
    };
    const fields = new Fields({ store, streamer, config: async () => config, resolve });
    return { fields, bad, calls: () => calls };
  }

  it("one that fails is marked and doesn't hold up the others; trying it again clears the mark", async () => {
    const me = threeSubjects();
    const { fields, bad } = badAbout(["Geometry"]);
    await fields.prepare(me);
    expect(written()).toEqual(["algebra", "statistics"]);
    expect(fields.state.error).toMatch(/couldn't be used/);
    expect(Object.keys(fields.state.failed)).toEqual(["geometry"]);
    bad.clear();
    await fields.prepare(me, "geometry");
    expect(fields.state).toMatchObject({ error: null, failed: {} });
    expect(fields.toSetUp().size).toBe(0);
  });

  it("one tried again in the same run, and done, leaves no error behind", async () => {
    const me = threeSubjects(); // Statistics is first in line
    let retried = false;
    const { fields, bad } = badAbout(["Statistics"], () => {
      if (retried || !fields.state.failed.statistics) return;
      retried = true;
      bad.clear();
      void fields.prepare(me, "statistics");
    });
    await fields.prepare(me);
    expect(retried).toBe(true);
    expect(fields.state).toMatchObject({ running: false, error: null, failed: {} });
    expect(fields.toSetUp().size).toBe(0);
  });

  it("a goal whose concepts can't be placed doesn't hold up the subjects", async () => {
    const me = threeSubjects();
    store.addConcept(newGoal().id, { title: "Unplaceable", pack: "math", masteryCriteria: "Can do it" });
    const { fields } = badAbout(["Unplaceable"]);
    await fields.prepare(me);
    expect(written()).toEqual(["algebra", "geometry", "statistics"]);
    expect(fields.state.error).toMatch(/couldn't be used/);
  });

  it("stops after two failures in a row, and at once when the model can't be reached", async () => {
    const me = threeSubjects();
    const badly = badAbout(["Algebra", "Geometry", "Statistics"]);
    await badly.fields.prepare(me);
    expect(badly.calls()).toBe(4); // two subjects, each asked again once
    expect(badly.fields.state).toMatchObject({ running: false, waiting: [] });
    expect(Object.values(badly.fields.state.failed).map((m) => m.startsWith("Not tried"))).toEqual([false, false, true]); // the third is said to be left

    const away: Streamer = { streamSimple: () => { throw new Error("The model is away."); } };
    const fields = new Fields({ store, streamer: away, config: async () => config, resolve });
    await fields.prepare(me);
    expect(Object.values(fields.state.failed).filter((m) => m.startsWith("Not tried"))).toHaveLength(2);
    expect(fields.state.error).toMatch(/away/);
  });

  it("shows a learner nothing of another learner's run, and pressing Set up all does only one's own", async () => {
    const maya = threeSubjects();
    store.addConcept(newGoal().id, { title: "Private matter", pack: "math", masteryCriteria: "Can do it" });
    const ben = learner("9", "Ben").id;
    const bens = store.addConcept(newGoal().id, { title: "Ben's own", pack: "math", masteryCriteria: "Can do it" });
    store.db.run("UPDATE concepts SET subfield_id = 'algebra' WHERE id = ?", bens);
    const seenByBen: PrepareState[] = [];
    const { fields } = badAbout(["Geometry"], () => seenByBen.push(fields.state));
    await fields.prepare(maya);
    expect(seenByBen.length).toBeGreaterThan(3);
    for (const s of seenByBen) expect(s).toEqual({ running: false, error: null, now: null, waiting: [], done: 0, total: 0, failed: {} });
    expect([...fields.toSetUp().keys()]).toEqual(["algebra"]); // Maya's run left it
    await fields.prepare(ben);
    expect(fields.toSetUp().size).toBe(0);
    expect(store.db.get<{ at: string | null }>("SELECT syllabus_mapped_at AS at FROM concepts WHERE id = ?", bens)!.at).not.toBeNull();
  });

  it("when the run stops, whoever waited is told why, and the count starts at their own", async () => {
    const maya = threeSubjects();
    const ben = learner("9", "Ben").id;
    const bens = store.addConcept(newGoal().id, { title: "Ben's own", pack: "math", masteryCriteria: "Can do it" });
    store.db.run("UPDATE concepts SET subfield_id = 'algebra' WHERE id = ?", bens);
    let call = 0;
    let seenByBen: PrepareState | null = null;
    const m = model();
    const streamer: Streamer = {
      streamSimple: (model_, context, options) => {
        call++;
        if (call === 1) void fields.prepare(ben); // Ben presses Set up all while Maya's first subject is out
        if (call === 3) seenByBen = fields.state; // Ben is shown: one of his, not Maya's done before
        if (call === 4) throw new Error("The model is away.");
        return m.streamer.streamSimple(model_, context, options);
      },
    };
    const fields = new Fields({ store, streamer, config: async () => config, resolve });
    await fields.prepare(maya);
    expect(seenByBen).toMatchObject({ running: true, done: 0, total: 1 });
    expect(fields.state.running).toBe(false);
    expect(fields.state.error).toMatch(/away/);
    expect([...fields.toSetUp().keys()]).toEqual(["algebra"]);
    expect(Object.keys(fields.state.failed)).toEqual(["algebra"]);
  });
});

describe("two learners of different ages in one subfield", () => {
  it("each has their own start, rungs, level and pending work", () => {
    const ada = learner(null, "Ada");
    subfield("academic", HIGH_SCHOOL);
    const hers = work(HIGH_SCHOOL);
    const maya = learner("7", "Maya");
    const mayas = work(HIGH_SCHOOL);
    const { fields } = model();
    expect(fields.pending().noSyllabus).toBe(1);
    const of = (id: string) => standingView(store, new Date(), id)[0]!.subfields[0]!;
    expect(of(ada.id).standing).toMatchObject({ held: HIGH_SCHOOL, ahead: null });
    expect(of(maya.id).standing).toMatchObject({ held: -1, ahead: "High school" });
    expect(brief(hers)).toContain("high school level");
    expect(brief(mayas)).toContain("They are ahead in Probability");

    store.switchLearner(ada.id);
    expect(fields.pending()).toEqual({ untagged: 0, noSyllabus: 0, unmapped: 0 });
    writeRungs(0, 2); // the lower rungs are written for Maya: nothing changes for Ada
    expect(of(ada.id).rungs!.map((r) => r.rung)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(of(maya.id).rungs!.map((r) => r.rung)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("a database from before the two rungs", () => {
  const BEFORE = 60;
  const T = "2026-12-01T00:00:00Z";

  /** Ada (no grade) and Maya (grade 7), both high-school students in Probability with a passed exam; Maya has another exam open. */
  function oldDatabase(): string {
    const path = join(home, "old.sqlite");
    const raw = new DatabaseSync(path);
    raw.exec("PRAGMA foreign_keys = ON;");
    for (const sql of MIGRATIONS.slice(0, BEFORE)) raw.exec(sql);
    raw.exec(`PRAGMA user_version = ${BEFORE};
      INSERT INTO learners (id, name, language, timezone, grade, current, created_at, updated_at) VALUES ('ada', 'Ada', 'en', 'UTC', NULL, 1, '${T}', '${T}'), ('maya', 'Maya', 'en', 'UTC', '7', 0, '${T}', '${T}');
      INSERT INTO subfields (id, field, name, ladder, created_at) VALUES ('prob', 'Mathematics', 'Probability', 'academic', '${T}'), ('es', 'Languages', 'Spanish', 'cefr', '${T}');`);
    for (const [sub, n] of [["prob", 6], ["es", 6]] as const) {
      for (let r = 0; r < n; r++) {
        raw.prepare("INSERT INTO rungs (subfield_id, rung, capability) VALUES (?, ?, ?)").run(sub, r, `${sub} ${r}`);
        raw.prepare("INSERT INTO syllabus_entries (subfield_id, rung, position, text) VALUES (?, ?, 0, ?)").run(sub, r, `${sub} entry ${r}`);
      }
    }
    for (const who of ["ada", "maya"]) {
      raw.exec(`INSERT INTO goals (id, slug, kind, statement, weekly_hours, target_level, mode, language, created_at, updated_at, learner_id) VALUES ('g-${who}', 'g-${who}', 'competence', 'G', 3, 'working', 'relaxed', 'en', '${T}', '${T}', '${who}');
        INSERT INTO concepts (id, goal_id, title, pack, mastery_criteria, position, subfield_id, syllabus_mapped_at) VALUES ('c-${who}', 'g-${who}', 'Chance', 'math', 'x', 0, 'prob', '${T}'), ('s-${who}', 'g-${who}', 'Greetings', 'general', 'x', 1, 'es', '${T}');
        INSERT INTO syllabus_matches (entry_id, concept_id, coverage) SELECT id, 'c-${who}', 'full' FROM syllabus_entries WHERE text = 'prob entry 0';
        INSERT INTO standing (learner_id, subfield_id, held_rung, reached_at, examined_rung, examined_at) VALUES ('${who}', 'prob', 0, '${T}', 0, '${T}'), ('${who}', 'es', 1, '${T}', NULL, NULL);
        INSERT INTO standing_exams (id, learner_id, subfield_id, rung, status, concept_ids, minutes, pledged_at, created_at, result, score) VALUES ('e-${who}', '${who}', 'prob', 0, 'done', '[]', 10, '${T}', '${T}', '{"concepts":[],"passed":true,"late":0,"secondOpinions":0}', 1);`);
    }
    raw.exec(`INSERT INTO standing_exams (id, learner_id, subfield_id, rung, status, concept_ids, minutes, pledged_at, created_at) VALUES ('open', 'maya', 'prob', 0, 'open', '[]', 10, '${T}', '${T}');`);
    raw.close();
    return path;
  }

  it("shifts the academic rungs, and works a grade-7 learner's level out again", () => {
    const old = new Store(oldDatabase());
    try {
      const row = (who: string, sub: string) => old.db.get("SELECT held_rung, examined_rung, earned_from FROM standing WHERE learner_id = ? AND subfield_id = ?", who, sub);
      expect(row("ada", "prob")).toEqual({ held_rung: 2, examined_rung: 2, earned_from: 2 });
      expect(row("maya", "prob")).toBeUndefined();
      for (const who of ["ada", "maya"]) expect(row(who, "es")).toEqual({ held_rung: 1, examined_rung: null, earned_from: 0 }); // other ladders stay
      const rungs = (table: string, sub: string) => old.db.all<{ rung: number }>(`SELECT rung FROM ${table} WHERE subfield_id = ? ORDER BY rung`, sub).map((r) => r.rung);
      expect(old.db.all("SELECT rung, capability FROM rungs WHERE subfield_id = 'prob' ORDER BY rung LIMIT 2")).toEqual([{ rung: 2, capability: "prob 0" }, { rung: 3, capability: "prob 1" }]);
      expect(rungs("syllabus_entries", "prob")).toEqual([2, 3, 4, 5, 6, 7]);
      expect(rungs("rungs", "es")).toEqual([0, 1, 2, 3, 4, 5]);
      expect(rungs("standing_exams", "prob")).toEqual([2, 2, 2]);
      expect(new StandingExams({ store: old, streamer: noModel }).get("e-ada").rungName).toBe("High school");

      // Ada: as before. Maya: no longer a high-school student, with middle school to write and match.
      const of = (who: string) => standingView(old, new Date(), who).find((f) => f.field === "Mathematics")!.subfields[0]!;
      expect(of("ada").standing).toMatchObject({ held: 2, examined: 2 });
      expect(of("maya").standing).toMatchObject({ held: -1, examined: null, unwritten: "Middle school" });
      const fields = new Fields({ store: old, streamer: noModel, config: async () => config });
      expect(fields.pending()).toEqual({ untagged: 0, noSyllabus: 0, unmapped: 0 });
      old.switchLearner("maya");
      expect(fields.pending()).toEqual({ untagged: 0, noSyllabus: 1, unmapped: 1 });
    } finally {
      old.close();
    }
  });

  it("an exam open or passed before counts once its rung is reached, and not sooner", async () => {
    const old = new Store(oldDatabase());
    try {
      const of = () => standingView(old, new Date(), "maya").find((f) => f.field === "Mathematics")!.subfields[0]!;
      await new StandingExams({ store: old, streamer: noModel }).finish("open", config);
      expect(of().standing).toMatchObject({ held: -1, examined: null });

      old.db.run("INSERT INTO rungs (subfield_id, rung, capability) VALUES ('prob', 1, 'Middle')");
      const entry = old.db.run("INSERT INTO syllabus_entries (subfield_id, rung, position, text) VALUES ('prob', 1, 0, 'Simple chance')").lastInsertRowid;
      old.db.run("INSERT INTO syllabus_matches (entry_id, concept_id, coverage) VALUES (?, 'c-maya', 'full')", entry);
      for (let k = 0; k < 3; k++) old.recordEvidence("c-maya", { kind: "practice", score: 1, grader: "deterministic" });
      expect(of().standing).toMatchObject({ held: 2, examined: 2, rusty: false });
    } finally {
      old.close();
    }
  });
});
