import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BuildStep } from "../models/build-record.ts";
import { forgetUnusedTexts, keepBatchRecord, latestPlanRecord, recordOf, recordOfPlan, recordOfSession, saveBuildRecord, TEXT_CAP, textPieces, versionOf, versionsOf, VERSIONS_KEPT } from "./build-records.ts";
import { statePath } from "./db.ts";
import { MIGRATIONS } from "./migrations.ts";
import { Store } from "./store.ts";

// How a lesson or a roadmap was made (PX1): kept by version, its long text once.

let home: string;
let store: Store;
let goalId: string;
let conceptId: string;

const MATERIAL = "The course document's pages about osmosis. ".repeat(100);

const steps = (request: string): BuildStep[] => [
  {
    kind: "model",
    label: "Write the lesson",
    purpose: "lesson",
    model: "anthropic/claude-haiku-5-5",
    system: "You write lessons. ".repeat(80),
    messages: [{ role: "user", text: request }],
    reply: '{"title":"Osmosis"}',
    tokens: { input: 1200, output: 800, cacheRead: 0, cacheWrite: 0 },
    status: "ok",
  },
  { kind: "code", label: "Prove the worked examples", found: "3 of 3 proved right by code." },
];

const lessonRecord = (request: string) => {
  const sessionId = store.createSession(goalId, "h", {});
  saveBuildRecord(store.db, { kind: "lesson", goalId, subject: conceptId, sessionId, model: "anthropic/claude-haiku-5-5", steps: steps(request) });
  return sessionId;
};
const count = (table: string) => store.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-records-"));
  store = new Store(statePath(home));
  store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [] });
  goalId = store.createGoal({ kind: "competence", statement: "Biology basics", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" }).id;
  conceptId = store.addConcept(goalId, { title: "Osmosis", pack: "general", masteryCriteria: "Explain osmosis" });
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

describe("a build's record (PX1)", () => {
  it("keeps every step as it was sent, short text in the step and long text once by its hash", () => {
    const first = lessonRecord(`Teach osmosis.\n\n${MATERIAL}`);
    const second = lessonRecord(`Teach osmosis again.\n\n${MATERIAL}`);
    const record = recordOfSession(store.db, first)!;
    expect(record.version).toBe(1);
    expect(record.steps).toEqual(steps(`Teach osmosis.\n\n${MATERIAL}`));
    expect(recordOfSession(store.db, second)!.version).toBe(2);
    // The system prompt is the same in both, and stored once; each request is its own.
    expect(count("prompt_texts")).toBe(3);
    // Short text (the reply here) stays in the step.
    expect(store.db.get<{ steps: string }>("SELECT steps FROM build_records WHERE session_id = ?", first)!.steps).toContain('{\\"title\\":\\"Osmosis\\"}');
  });

  it("stores the material it was sent once, across versions with another focus and the retries within one, and gives the text back exactly", () => {
    const material = `<<<source Biology notes\n${MATERIAL}\nsource>>>\n--- My syllabus (notes) ---\n${MATERIAL.toUpperCase()}\n--- end of My syllabus ---`;
    const request = (focus: string) => `Teach osmosis. Focus: ${focus}.\n\n${material}\n\nJSON only.`;
    const first = lessonRecord(request("membranes"));
    // The same request again (the simpler rewrite, a retry), and another version with another focus.
    const sessionId = store.createSession(goalId, "h", {});
    const retried: BuildStep[] = [steps(request("cells"))[0]!, steps(`${request("cells")}\n\nShorter sentences, please.`)[0]!];
    saveBuildRecord(store.db, { kind: "lesson", goalId, subject: conceptId, sessionId, model: "m/x", steps: retried });
    // The system prompt and the two blocks of material: nothing else is long enough to be stored apart.
    expect(count("prompt_texts")).toBe(3);
    const [one] = recordOfSession(store.db, first)!.steps;
    expect(one?.kind === "model" && one.messages[0]!.text).toBe(request("membranes"));
    const [, again] = recordOfSession(store.db, sessionId)!.steps;
    expect(again?.kind === "model" && again.messages[0]!.text).toBe(`${request("cells")}\n\nShorter sentences, please.`);
  });

  it("cuts a prompt into its material and the text around it, losing nothing", () => {
    const text = "Before.\n<<<page 3\nPage text.\npage>>>\nBetween.\n--- Notes (notes) ---\nA note.\n--- end of Notes ---";
    const pieces = textPieces(text);
    expect(pieces.map((p) => [p.material, p.text])).toEqual([
      [false, "Before.\n"],
      [true, "<<<page 3\nPage text.\npage>>>"],
      [false, "\nBetween.\n"],
      [true, "--- Notes (notes) ---\nA note.\n--- end of Notes ---"],
    ]);
    expect(pieces.map((p) => p.text).join("")).toBe(text);
    expect(textPieces("<<<source\nnever closed")).toEqual([{ text: "<<<source\nnever closed", material: false }]);
  });

  it("keeps the last five versions, and lets go of text only older ones used", () => {
    const sessions: string[] = [];
    for (let i = 0; i < VERSIONS_KEPT + 2; i++) sessions.push(lessonRecord(`Request number ${i}. ${MATERIAL}`));
    const latest = recordOfSession(store.db, sessions.at(-1)!)!;
    expect(versionsOf(store.db, latest).map((v) => v.version)).toEqual([7, 6, 5, 4, 3]);
    expect(recordOfSession(store.db, sessions[0]!)).toBeNull();
    expect(versionOf(store.db, latest, 3)!.sessionId).toBe(sessions[2]);
    expect(versionOf(store.db, latest, 1)).toBeNull();
    // One system prompt, and the five requests still used.
    expect(count("prompt_texts")).toBe(1 + VERSIONS_KEPT);
  });

  it("goes with what it is about: a lesson deleted, a goal deleted", () => {
    const sessionId = lessonRecord(`Teach osmosis. ${MATERIAL}`);
    // (A plan's body isn't read here.)
    const planId = Number(store.db.run("INSERT INTO plans (goal_id, status, body, created_at) VALUES (?, 'draft', '{}', ?)", goalId, new Date().toISOString()).lastInsertRowid);
    saveBuildRecord(store.db, { kind: "plan", goalId, subject: goalId, planId, model: "m/x", steps: steps(`Plan it. ${MATERIAL}`) });
    expect(recordOfPlan(store.db, planId)!.kind).toBe("plan");
    store.db.run("DELETE FROM sessions WHERE id = ?", sessionId);
    expect(count("build_records")).toBe(1);
    store.deleteGoal(goalId);
    expect(count("build_records")).toBe(0);
    // The text they used goes with them.
    expect(count("prompt_texts")).toBe(0);
  });

  it("gives a queue item's roadmap only the record made while its build ran", () => {
    saveBuildRecord(store.db, { kind: "plan", goalId, subject: goalId, model: "m/x", steps: [] }, "2026-12-17T10:00:00.000Z");
    saveBuildRecord(store.db, { kind: "plan", goalId, subject: goalId, model: "m/y", steps: [] }, "2026-12-17T12:00:00.000Z");
    expect(latestPlanRecord(store.db, goalId, "2026-12-17T09:59:00.000Z", "2026-12-17T10:01:00.000Z")!.model).toBe("m/x");
    expect(latestPlanRecord(store.db, goalId, "2026-12-17T09:59:00.000Z", null)!.model).toBe("m/y");
    expect(latestPlanRecord(store.db, goalId, "2026-12-17T10:30:00.000Z", "2026-12-17T11:00:00.000Z")).toBeNull();
  });

  it("keeps text whole up to a cap far past any prompt", () => {
    const long = "x".repeat(TEXT_CAP + 10);
    const sessionId = lessonRecord(long);
    const kept = recordOfSession(store.db, sessionId)!.steps[0]!;
    expect(kept.kind === "model" && kept.messages[0]!.text).toBe(`${"x".repeat(TEXT_CAP)}\n… 10 characters left out …`);
  });

  it("is read only for the learner shown", () => {
    const sessionId = lessonRecord(`Teach osmosis. ${MATERIAL}`);
    const other = store.addLearner({ name: "Grace", language: "en", timezone: "UTC", slots: [] });
    store.switchLearner(other.id);
    expect(recordOfSession(store.db, sessionId)).toBeNull();
  });
});

describe("records of everything else (PX2)", () => {
  it("marks a batch's problems with its record, and goes with their concept", () => {
    const ids = [1, 2].map((k) => store.addItem(conceptId, "history", "short", { prompt: `Q${k}` }, 2, "m/x"));
    keepBatchRecord(store.db, { kind: "practice", goalId, conceptId, model: "m/x", steps: steps(`Write problems. ${MATERIAL}`) }, ids);
    const recordId = store.item(ids[0]!).recordId!;
    expect(store.item(ids[1]!).recordId).toBe(recordId);
    expect(recordOf(store.db, "practice", String(recordId))).toMatchObject({ kind: "practice", version: 1 });
    // A batch with no problems keeps nothing.
    keepBatchRecord(store.db, { kind: "practice", goalId, conceptId, model: "m/x", steps: [] }, []);
    expect(count("build_records")).toBe(1);
    store.db.run("DELETE FROM concepts WHERE id = ?", conceptId);
    expect(count("build_records")).toBe(0);
  });

  it("keeps a syllabus's record with no goal, readable by every learner", () => {
    const subfield = "sf1";
    store.db.run("INSERT INTO subfields (id, field, name, ladder, created_at) VALUES (?, 'Mathematics', 'Topology', 'academic', ?)", subfield, new Date().toISOString());
    saveBuildRecord(store.db, { kind: "syllabus", goalId: null, subject: subfield, subfieldId: subfield, model: "m/x", steps: steps("Write the syllabus.") });
    store.switchLearner(store.addLearner({ name: "Grace", language: "en", timezone: "UTC", slots: [] }).id);
    expect(recordOf(store.db, "syllabus", subfield)).toMatchObject({ goalId: null, version: 1 });
    store.db.run("DELETE FROM subfields WHERE id = ?", subfield);
    expect(count("build_records")).toBe(0);
  });
});

describe("migration 67: records of everything else (PX2)", () => {
  it("keeps the records already kept, with their text, and takes the new kinds", () => {
    const path = join(home, "before-px2.sqlite");
    const raw = new DatabaseSync(path);
    raw.exec("PRAGMA foreign_keys = ON;");
    for (const sql of MIGRATIONS.slice(0, 66)) raw.exec(sql);
    raw.exec(`PRAGMA user_version = 66;
      INSERT INTO learners (id, name, language, timezone, current, created_at, updated_at) VALUES ('l1', 'Ada', 'en', 'UTC', 1, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
      INSERT INTO goals (id, slug, kind, statement, weekly_hours, target_level, mode, language, learner_id, created_at, updated_at)
        VALUES ('g1', 'biology', 'competence', 'Biology', 3, 'working', 'relaxed', 'en', 'l1', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
      INSERT INTO concepts (id, goal_id, title, pack, mastery_criteria, position) VALUES ('c1', 'g1', 'Osmosis', 'general', 'x', 0);
      INSERT INTO sessions (id, goal_id, status, inputs_hash, blueprint, created_at) VALUES ('s1', 'g1', 'ready', 'h', '{}', '2026-12-01T00:00:00Z');
      INSERT INTO prompt_texts (hash, text, size) VALUES ('h1', 'The pages.', 10);
      INSERT INTO build_records (id, learner_id, goal_id, kind, subject, session_id, version, model, steps, created_at)
        VALUES (1, 'l1', 'g1', 'lesson', 'c1', 's1', 1, 'm/x', '[{"kind":"model","label":"Write the lesson","purpose":"lesson","model":"m/x","system":{"text":"Be brief."},"messages":[{"role":"user","parts":[{"hash":"h1","size":10}]}],"reply":{"text":"{}"},"tokens":{"input":1,"output":1,"cacheRead":0,"cacheWrite":0},"status":"ok"}]', '2026-12-01T00:00:00Z');
      INSERT INTO build_record_texts (record_id, hash) VALUES (1, 'h1');
      INSERT INTO sessions (id, goal_id, status, inputs_hash, blueprint, created_at) VALUES ('s2', 'g1', 'ready', 'h', '{}', '2026-12-01T00:00:00Z');
      INSERT INTO build_records (id, learner_id, goal_id, kind, subject, session_id, version, how, from_record_id, model, steps, created_at)
        VALUES (2, 'l1', 'g1', 'lesson', 'c1', 's2', 2, 'same', 1, 'm/x', '[]', '2026-12-02T00:00:00Z');`);
    raw.close();
    const old = new Store(path);
    try {
      const record = recordOfSession(old.db, "s1")!;
      expect(record.steps[0]!.kind === "model" && record.steps[0]!.messages[0]!.text).toBe("The pages.");
      expect(old.db.all("SELECT record_id, hash FROM build_record_texts")).toEqual([{ record_id: 1, hash: "h1" }]);
      // A version built from another still says which, and how.
      expect(old.db.get("SELECT how, from_record_id FROM build_records WHERE id = 2")).toEqual({ how: "same", from_record_id: 1 });
      expect(old.db.all("PRAGMA foreign_key_check")).toEqual([]);
      // The new table refers to itself by its own name.
      expect(old.db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'build_records'")!.sql).not.toContain("build_records_next");
      saveBuildRecord(old.db, { kind: "practice", goalId: "g1", subject: "i1", conceptId: "c1", model: "m/x", steps: [] });
      expect(old.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM build_records")!.n).toBe(3);
      expect(old.db.get("SELECT record_id FROM items LIMIT 0")).toBeUndefined();
      expect(old.db.get("SELECT record_id FROM library_sources LIMIT 0")).toBeUndefined();
      // Text still goes with the last record that uses it.
      old.db.run("DELETE FROM sessions WHERE id IN ('s1', 's2')");
      forgetUnusedTexts(old.db);
      expect(old.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM prompt_texts")!.n).toBe(0);
    } finally {
      old.close();
    }
  });
});
