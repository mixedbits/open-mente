import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BuildStep } from "../models/build-record.ts";
import { latestPlanRecord, recordOfPlan, recordOfSession, saveBuildRecord, TEXT_CAP, textPieces, versionOf, versionsOf, VERSIONS_KEPT } from "./build-records.ts";
import { statePath } from "./db.ts";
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
