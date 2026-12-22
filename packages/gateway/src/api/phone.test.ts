import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nacl from "tweetnacl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigSchema, loadConfig, saveConfig } from "../config.ts";
import { visionChain } from "../models/vision.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { PhoneLinks } from "../phone/phone.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { setUsageRecorder } from "../usage/scope.ts";
import { addAssignment, deleteAssignment, updateAssignment } from "../homework/assignments.ts";
import { lessonQuestions, phoneGrading, phoneNote, phoneQuestions } from "./phone.ts";
import { deleteNote, getNote, listNotes, goalNotebook, MAX_DOC_CHARS } from "../notes/notes.ts";
import { setGatewayHost } from "../net/egress.ts";
import { sessionView } from "./session-view.ts";
import { SessionPreparer } from "../session/prepare.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

let home: string;
let store: Store;
let server: Server;
let phone: PhoneLinks;
let base: string;
let sessionId: string;
const recorded: Record<string, unknown>[] = [];
const json = { "content-type": "application/json" };

/** How many pictures each call was shown (PH9). */
const pictures: number[] = [];
const streamer: Streamer = {
  streamSimple: (_m, c) =>
    (async function* (): AsyncGenerator<StreamEvent> {
      // The grader answers in its own shape; reading a photo, with what was written.
      const grading = (c.systemPrompt ?? "").includes("grade a learner's short written answer");
      const content = c.messages[0]?.content;
      const images = Array.isArray(content) ? content.filter((p) => p.type === "image") : [];
      const shown = images.length;
      pictures.push(shown);
      // Graded from a photo: what it says comes back with the grade (a blank page, here all zeros, has no answer).
      const blank = images.some((p) => "data" in p && /^\/9j\/4AAAAAAA/.test(p.data));
      const graded = blank
        ? '```json\n{"score": 0, "feedback": "There is nothing written.", "misconception": null, "transcript": "[no answer in the photo]"}\n```'
        : shown
          ? '```json\n{"score": 0.5, "feedback": "Half way: say why.", "misconception": null, "transcript": "near $a$"}\n```' : '```json\n{"score": 0.9, "feedback": "Yes: near a, not at a.", "misconception": null}\n```';
      yield { type: "text_delta", delta: grading ? graded : "$2 + 2 = 4$" };
      yield { type: "done", reason: "stop", message: { usage: { input: 2000, output: 20, cacheRead: 0, cacheWrite: 0 } } };
    })(),
};

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-phone-api-"));
  await mkdir(join(home, "web", "assets"), { recursive: true });
  await writeFile(join(home, "web", "phone.html"), "<!doctype html><title>phone</title>");
  // A model that can see pictures (PH9); the calls go to the stub below whatever it's called (so its key is never used).
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  await saveConfig(ConfigSchema.parse({ models: { primary: "anthropic/claude-test" } }), home);
  store = new Store(statePath(home));
  const goal = store.createGoal({ kind: "competence", statement: "Learn limits", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  const conceptId = store.addConcept(goal.id, { title: "Limits", pack: "general", masteryCriteria: "Explains a limit" });
  sessionId = store.createSession(goal.id, "h", { focus: { conceptId, title: "Limits", pack: "general", masteryCriteria: "Explains a limit" } });
  const lesson = { title: "Limits", intro: "x", sections: [], workedExamples: [], keyIdeas: ["k"], commonMistakes: [], cards: [], checkQuestions: [{ question: "Why does the limit ignore $f(a)$?", rubric: ["near, not at"] }, { kind: "choice", question: "Which limit exists?", options: ["A", "B", "C"], correct: 1, mistakes: [null, null, null], rubric: ["the key stays here"] }], tooBig: null };
  store.updateSession(sessionId, { status: "active", assets: { lesson, itemIds: [], models: {}, rejectedPractice: 0 } });
  phone = new PhoneLinks({ webDir: join(home, "web"), questions: (id) => phoneQuestions(store, id), address: () => "127.0.0.1", ...phoneGrading(() => base, TEST_TOKEN), sees: async (role) => (await visionChain(await loadConfig(home), role)).length > 0, limits: { gapMs: 0 } });
  recorded.length = 0;
  pictures.length = 0;
  setUsageRecorder((call) => void recorded.push(call as unknown as Record<string, unknown>));
  server = createGateway({ token: TEST_TOKEN, store, home, streamer, phone, preparer: new SessionPreparer({ store, streamer, home }), resolve: async () => ({ provider: { id: "ollama" } as never, modelId: "test", apiKey: "" }) } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
  // The phone grades through the gateway's own routes, the one host its requests may reach (D151).
  setGatewayHost(new URL(base).host);
});
afterEach(async () => {
  setUsageRecorder(null);
  vi.unstubAllEnvs();
  phone.shutdown();
  await new Promise((done) => server.close(done));
  store.close();
  await rm(home, { recursive: true, force: true });
});

/** Send a photo the way the phone page does. */
async function sendPhoto(url: string, key: string, data: Buffer) {
  const { origin, pathname, hash } = new URL(url);
  const k = new Uint8Array(Buffer.from(hash.slice(1), "base64url"));
  const nonce = new Uint8Array(randomBytes(24));
  const c = nacl.secretbox(new Uint8Array(Buffer.from(JSON.stringify({ dir: "c", op: "photo", key, data: data.toString("base64"), device: "d".repeat(24), seq: Date.now() }))), nonce, k);
  return fetch(`${origin}${pathname}/x`, { method: "POST", body: JSON.stringify({ n: Buffer.from(nonce).toString("base64url"), c: Buffer.from(c).toString("base64url") }) });
}

describe("the computer's side of answering from a phone", () => {
  it("grades a question's photo itself when the grader can see it, and keeps what it says as the answer (PH9)", async () => {
    const link = await (await fetch(`${base}/api/sessions/${sessionId}/phone`, { method: "POST", headers: json, body: "{}" })).json();
    const submitUrl = (key: string) => `${base}/api/sessions/${sessionId}/phone/submit/${encodeURIComponent(key)}`;
    expect((await fetch(submitUrl("check:0"), { method: "POST", headers: json, body: "{}" })).status).toBe(404);
    // As large as the phone makes them: a few hundred kilobytes.
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(400_000)]);
    expect((await sendPhoto(link.url, "check:0", jpeg)).status).toBe(200);
    // The computer is told what a photo can be used for here.
    expect(await (await fetch(`${base}/api/sessions/${sessionId}/phone`)).json()).toMatchObject({ sees: { read: true, grade: true } });

    const r = await (await fetch(submitUrl("check:0"), { method: "POST", headers: json, body: "{}" })).json();
    expect(r.result).toEqual({ score: 0.5, correct: null, feedback: "Half way: say why." });
    // One call, shown the picture; what the grader read in it is the answer kept, and the photo is forgotten.
    expect(pictures).toEqual([1]);
    expect(store.session(sessionId).progress.checks).toMatchObject([{ index: 0, answer: "near $a$", score: 0.5 }]);
    expect(r.status.photos).toEqual([]);
    expect(recorded).toMatchObject([{ sessionId, purpose: "grade", role: "grader", status: "ok" }]);

    // A photo with no answer in it isn't counted: nothing is kept, and the answer above stands.
    const blank = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000)]);
    expect((await sendPhoto(link.url, "check:0", blank)).status).toBe(200);
    const empty = await fetch(submitUrl("check:0"), { method: "POST", headers: json, body: "{}" });
    expect([empty.status, (await empty.json()).message]).toEqual([502, expect.stringContaining("isn't counted")]);
    expect(store.session(sessionId).progress.checks).toMatchObject([{ index: 0, answer: "near $a$", score: 0.5 }]);

    // A multiple-choice question isn't graded from a photo (nor can one be sent for it).
    expect((await sendPhoto(link.url, "check:1", jpeg)).status).toBe(200);
    expect((await fetch(submitUrl("check:1"), { method: "POST", headers: json, body: "{}" })).status).toBe(409);

    // A model that can't see: neither read nor graded from the photo, and nothing is called.
    await saveConfig(ConfigSchema.parse({ models: { primary: "openai/gpt-test" } }), home);
    expect((await sendPhoto(link.url, "check:0", jpeg)).status).toBe(200);
    expect(await (await fetch(`${base}/api/sessions/${sessionId}/phone`)).json()).toMatchObject({ sees: { read: false, grade: false } });
    const refused = await fetch(submitUrl("check:0"), { method: "POST", headers: json, body: "{}" });
    expect([refused.status, (await refused.json()).error]).toEqual([409, "no_vision"]);
    const unread = await fetch(`${base}/api/sessions/${sessionId}/phone/read/${encodeURIComponent("check:0")}`, { method: "POST", headers: json, body: "{}" });
    expect([unread.status, (await unread.json()).error]).toEqual([409, "no_vision"]);
    // Nor through the lesson's own route, sent a photo directly.
    const direct = await fetch(`${base}/api/sessions/${sessionId}/check`, { method: "POST", headers: json, body: JSON.stringify({ index: 0, photo: jpeg.toString("base64") }) });
    expect([direct.status, (await direct.json()).error]).toEqual([409, "no_vision"]);
    expect(pictures).toEqual([1, 1]);
  });

  it("opens a link on a practice page or a worksheet, with its problems (PH7)", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Algebra", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const conceptId = store.addConcept(goal.id, { title: "Linear equations", pack: "math", masteryCriteria: "Solves them" });
    const rest = { solution: "Because.", hints: [], difficulty: 1 };
    const practised = store.addItem(conceptId, "math", "numeric", { type: "numeric", prompt: "Compute 1+1.", answer: "2", check: "1+1", ...rest }, 1, null);
    const onSheet = store.addItem(conceptId, "math", "numeric", { type: "numeric", prompt: "Compute 2+2.", answer: "4", check: "2+2", ...rest }, 1, null);
    const sheet = store.createWorksheet(goal.id, "Friday", [onSheet], 1);

    // The practice page's problems (not the worksheet's), worked out as on the computer; the answer never goes.
    const practice = phoneQuestions(store, `practice:${conceptId}`)!;
    expect(practice.title).toBe("Linear equations");
    expect(practice.questions).toMatchObject([{ key: `item:${practised}`, group: "Practice", prompt: "Compute 1+1.", typed: true, worked: true, gradable: true, result: null }]);
    expect(JSON.stringify(practice)).not.toContain("1+1\"");
    const worksheet = phoneQuestions(store, `worksheet:${sheet.id}`)!;
    expect(worksheet).toMatchObject({ title: "Friday", questions: [{ key: `item:${onSheet}`, group: "Problems" }] });
    expect(phoneQuestions(store, "practice:nope")).toBeNull();
    expect(phoneQuestions(store, "worksheet:nope")).toBeNull();

    // The routes: open, report, close; an unknown page is not found.
    for (const target of [`/api/concepts/${conceptId}/practice`, `/api/worksheets/${sheet.id}`, `/api/worksheets/${sheet.code}`]) {
      const opening = target.includes("practice") ? JSON.stringify({ ask: `item:${practised}` }) : "{}";
      const link = await (await fetch(`${base}${target}/phone`, { method: "POST", headers: json, body: opening })).json();
      // Opened at a question or not, the address holds nothing about it.
      expect(link.url).toMatch(/\/p\/[\w-]+#[\w-]+$/);
      expect(link.url).not.toContain("item");
      expect(await (await fetch(`${base}${target}/phone`)).json()).toMatchObject({ open: true, connected: false });
      // One question asked of the phone (PH12); one the page doesn't have isn't.
      const key = target.includes("practice") ? `item:${practised}` : `item:${onSheet}`;
      const asked = await fetch(`${base}${target}/phone/ask/${encodeURIComponent(key)}`, { method: "POST", headers: json, body: "{}" });
      expect(await asked.json()).toMatchObject({ open: true, asked: key });
      expect((await fetch(`${base}${target}/phone/ask/${encodeURIComponent("item:nope")}`, { method: "POST", headers: json, body: "{}" })).status).toBe(404);
      expect((await fetch(`${base}${target}/phone`, { method: "DELETE", headers: json, body: "{}" })).status).toBeLessThan(300);
      expect((await fetch(`${base}${target}/phone/ask/${encodeURIComponent(key)}`, { method: "POST", headers: json, body: "{}" })).status).toBe(404);
      expect(await (await fetch(`${base}${target}/phone`)).json()).toEqual({ open: false });
    }
    expect((await fetch(`${base}/api/concepts/nope/practice/phone`)).status).toBe(404);
    expect((await fetch(`${base}/api/worksheets/nope/phone`)).status).toBe(404);
  });

  it("opens a link on an open checkpoint: each question answered once, how it went held back until it is finished (PH11)", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "French Revolution", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const conceptId = store.addConcept(goal.id, { title: "Causes", pack: "history", masteryCriteria: "Explain the causes" });
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES (?, ?, 'Causes', 'Explain the causes', 0)", `m-${goal.id}`, goal.id);
    const assessmentId = `a-${goal.id}`;
    store.db.run("INSERT INTO assessments (id, goal_id, kind, milestone_id, status, concept_ids, created_at) VALUES (?, ?, 'checkpoint', ?, 'open', '[]', ?)", assessmentId, goal.id, `m-${goal.id}`, new Date().toISOString());
    const choice = { type: "choice", prompt: "Which year did the Estates-General meet?", options: ["1789", "1799", "1815"], correct: 0, mistakes: [null, "Napoleon's coup.", "Waterloo."], solution: "May 1789.", hints: [], difficulty: 1 };
    const itemId = store.addItem(conceptId, "history", "choice", choice, 1, null);
    store.db.run("UPDATE items SET assessment_id = ? WHERE id = ?", assessmentId, itemId);

    const key = `assessment:${assessmentId}`;
    const asked = phoneQuestions(store, key)!;
    expect(asked.title).toBe("Checkpoint: Causes");
    expect(asked.questions).toMatchObject([{ key: `item:${itemId}`, answer: "choice", options: ["1789", "1799", "1815"], gradable: true, exam: true, answered: false, result: null }]);
    // Nothing that gives the answer away.
    expect(JSON.stringify(asked)).not.toContain("Napoleon");
    expect(JSON.stringify(asked)).not.toContain("correct\":");

    // Answered from the phone: kept, with its grade held back; then it can't be answered again.
    const answered = await phoneGrading(() => base, TEST_TOKEN).submit(key, asked.questions[0]!, "0");
    expect(answered).toEqual({ score: 0, correct: null, feedback: null, recorded: true });
    expect(phoneQuestions(store, key)!.questions).toMatchObject([{ gradable: false, answered: true, result: null }]);

    // The route opens a link on it; once it is finished (or left), there is nothing to answer and the link ends.
    const link = await (await fetch(`${base}/api/assessments/${assessmentId}/phone`, { method: "POST", headers: json, body: "{}" })).json();
    expect(link.url).toMatch(/\/p\/[\w-]+#[\w-]+$/);
    store.db.run("UPDATE assessments SET status = 'done' WHERE id = ?", assessmentId);
    expect(phoneQuestions(store, key)).toBeNull();
    expect((await fetch(`${base}/api/assessments/nope/phone`)).status).toBe(404);
  });

  it("answers a check's math problem as practice's is, working and answer in one box graded by a model; a standing exam keeps the answer line (PW3)", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Calculus", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const conceptId = store.addConcept(goal.id, { title: "Limits at infinity", pack: "math", masteryCriteria: "Evaluates them" });
    const problem = { type: "numeric", prompt: "Evaluate $\\lim_{x\\to\\infty} \\ln(6x^2+1) - 2\\ln(x+3)$.", answer: "ln(6)", check: "log(6)", solution: "ln 6.", hints: [], difficulty: 2 };
    const assessmentId = `a-${goal.id}`;
    store.db.run("INSERT INTO assessments (id, goal_id, kind, status, concept_ids, created_at) VALUES (?, ?, 'diagnostic', 'open', '[]', ?)", assessmentId, goal.id, new Date().toISOString());
    const inCheck = store.addItem(conceptId, "math", "numeric", problem, 2, null);
    store.db.run("UPDATE items SET assessment_id = ? WHERE id = ?", assessmentId, inCheck);

    // On the phone: the working and the answer, from a photo too, as in practice; nothing of how it went.
    const key = `assessment:${assessmentId}`;
    const asked = phoneQuestions(store, key)!;
    expect(asked.questions).toMatchObject([{ key: `item:${inCheck}`, typed: true, worked: true, photo: true, exam: true, gradable: true }]);
    const working = "$\\ln\\frac{6x^2+1}{(x+3)^2}$\n$\\to \\ln 6$";
    expect(await phoneGrading(() => base, TEST_TOKEN).submit(key, asked.questions[0]!, working)).toEqual({ score: 0, correct: null, feedback: null, recorded: true });
    // Graded by a model, kept with the check for when it is finished.
    const first = store.item(inCheck).attempts[0]!;
    expect([first.response, first.score, first.model !== null]).toEqual([working, 0.9, true]);

    // A standing exam's problem stays on the answer line: its second opinions grade that line.
    const learnerId = store.db.get<{ learner_id: string }>("SELECT learner_id FROM goals WHERE id = ?", goal.id)!.learner_id;
    const now = new Date().toISOString();
    store.db.run("INSERT INTO subfields (id, field, name, ladder, created_at) VALUES ('calc', 'Mathematics', 'Calculus', 'academic', ?)", now);
    store.db.run("INSERT INTO standing_exams (id, learner_id, subfield_id, rung, status, concept_ids, minutes, pledged_at, created_at) VALUES ('e-1', ?, 'calc', 0, 'open', '[]', 10, ?, ?)", learnerId, now, now);
    const inExam = store.addItem(conceptId, "math", "numeric", problem, 2, null);
    store.db.run("UPDATE items SET assessment_id = 'e-1' WHERE id = ?", inExam);
    const refused = await fetch(`${base}/api/items/${inExam}/attempt`, { method: "POST", headers: json, body: JSON.stringify({ response: working, worked: true }) });
    expect([refused.status, (await refused.json()).error]).toEqual([409, "not_worked"]);
  });

  it("names the lesson's questions without what would give the answers away", () => {
    const q = lessonQuestions(store, sessionId)!;
    expect(q).toEqual({
      title: "Limits",
      questions: [
        // A written answer can be graded from a photo of it (PH9).
        { key: "check:0", group: "Check", prompt: "Why does the limit ignore $f(a)$?", typed: true, answer: "text", gradable: true, byModel: true, photo: true, result: null },
        // Multiple choice (MC2): the options go to the phone, the key doesn't; no model grades it.
        { key: "check:1", group: "Check", prompt: "Which limit exists?", typed: true, answer: "choice", options: ["A", "B", "C"], gradable: true, byModel: false, result: null },
        { key: "teach", group: "Teach-back", prompt: expect.stringContaining("Limits"), typed: true, answer: "text", gradable: false, result: null },
      ],
    });
    expect(JSON.stringify(q)).not.toContain("the key stays here");
    expect(JSON.stringify(q)).not.toContain("correct");
    expect(JSON.stringify(q)).not.toContain("near, not at");
    expect(lessonQuestions(store, "nope")).toBeNull();
    // Once graded on the computer, how it went goes with the question (a score; no feedback or rubric).
    const s = store.session(sessionId);
    store.updateSession(sessionId, { progress: { ...s.progress, checks: [{ index: 0, answer: "x", score: 0.75, feedback: "The rubric says near, not at.", misconception: null }] } });
    const graded = lessonQuestions(store, sessionId)!.questions[0]!;
    // With its feedback (PH4): the learner reads how it went on the phone. The rubric still never goes.
    expect(graded.result).toEqual({ score: 0.75, correct: null, feedback: "The rubric says near, not at." });
    store.updateSession(sessionId, { progress: { ...s.progress, checks: [{ index: 0, answer: "x", score: 0.75, feedback: "Close: say what the limit looks at.", misconception: null }] } });
    expect(JSON.stringify(lessonQuestions(store, sessionId))).not.toContain("near, not at");
  });

  it("keeps a photo of the learner's notes as a note from the lesson, and later ones as its pages (PT2)", () => {
    const keep = phoneNote(store);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
    const first = keep(sessionId, jpeg, "", null);
    expect(first.pages).toBe(1);
    const note = getNote(store, first.noteId);
    const s = store.session(sessionId);
    expect(note.notebookId).toBe(goalNotebook(store, s.goalId).id);
    expect(note.title).toBe("Notes: Limits");
    expect(note.origin).toMatchObject({ kind: "session", label: "Limits", sessionId, conceptId: expect.any(String) });
    expect(note.doc).toEqual({ type: "doc", content: [{ type: "image", attrs: { src: `data:image/jpeg;base64,${jpeg.toString("base64")}` } }] });
    expect(keep(sessionId, jpeg, "ignored", first.noteId)).toEqual({ noteId: first.noteId, pages: 2 });
    expect((getNote(store, first.noteId).doc as { content: unknown[] }).content).toHaveLength(2);
    // A title given names it.
    expect(getNote(store, keep(sessionId, jpeg, "Ch. 3 working", null).noteId).title).toBe("Ch. 3 working");
    expect(listNotes(store, note.notebookId)).toHaveLength(2);
    // A note that would pass the cap isn't changed.
    const big = Buffer.alloc(Math.ceil(MAX_DOC_CHARS * 0.6));
    keep(sessionId, big, "", first.noteId);
    expect(() => keep(sessionId, big, "", first.noteId)).toThrow(/new note/);
    expect((getNote(store, first.noteId).doc as { content: unknown[] }).content).toHaveLength(3);
    // Deleted on the computer since: the page starts a new note.
    deleteNote(store, first.noteId);
    const again = keep(sessionId, jpeg, "", first.noteId);
    expect(again.noteId).not.toBe(first.noteId);
    expect(again.pages).toBe(1);
  });

  it("keeps the pictures added from the phone when the computer saves a note edited before them (PT2)", async () => {
    const keep = phoneNote(store);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
    const { noteId } = keep(sessionId, jpeg, "", null);
    const opened = getNote(store, noteId);
    await new Promise((r) => setTimeout(r, 5));
    keep(sessionId, Buffer.from([0xff, 0xd8, 0xff, 9]), "", noteId);
    // Typed on the computer from the copy with one page: saved, the second page is kept after it.
    const typed = { type: "doc", content: [...(opened.doc as { content: unknown[] }).content, { type: "paragraph", content: [{ type: "text", text: "Base case first" }] }] };
    const put = (from: string) => fetch(`${base}/api/notes/${noteId}`, { method: "PUT", headers: { ...json, "x-openmente-token": TEST_TOKEN }, body: JSON.stringify({ doc: typed, base: from }) }).then((r) => r.json() as Promise<{ note: { doc: { content: { type: string }[] }; updatedAt: string }; stale: boolean }>);
    const r = await put(opened.updatedAt);
    expect(r.stale).toBe(true);
    expect(r.note.doc.content.map((n) => n.type)).toEqual(["image", "paragraph", "image"]);
    // From the copy saved, an image taken out stays out.
    const fresh = await put(r.note.updatedAt);
    expect(fresh.stale).toBe(false);
    expect(fresh.note.doc.content.map((n) => n.type)).toEqual(["image", "paragraph"]);
    // A picture taken out of the middle while a page came isn't brought back; the page is, once.
    const stale = fresh.note.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    keep(sessionId, Buffer.from([0xff, 0xd8, 0xff, 7]), "", noteId);
    const moved = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Base case first" }] }] };
    const r2 = await fetch(`${base}/api/notes/${noteId}`, { method: "PUT", headers: { ...json, "x-openmente-token": TEST_TOKEN }, body: JSON.stringify({ doc: moved, base: stale }) }).then((r) => r.json() as Promise<{ note: { doc: { content: { type: string; attrs?: { src: string } }[] } } }>);
    expect(r2.note.doc.content.map((n) => n.type)).toEqual(["paragraph", "image"]);
    expect(r2.note.doc.content[1]!.attrs!.src).toContain(Buffer.from([0xff, 0xd8, 0xff, 7]).toString("base64"));
  });

  it("leaves out the teach-back for a student in kindergarten to grade 2 (LR5)", async () => {
    expect(sessionView(store, store.session(sessionId), false).teach).not.toBeNull();
    const goal = store.createGoal({ kind: "competence", statement: "Counting", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en", grade: "1" });
    const focus = { conceptId: store.addConcept(goal.id, { title: "Counting to 10", pack: "general", masteryCriteria: "Counts to 10" }), title: "Counting to 10", pack: "general", masteryCriteria: "Counts to 10" };
    const young = store.createSession(goal.id, "h", { focus });
    const lesson = { title: "Counting to 10", intro: "x", sections: [], workedExamples: [], keyIdeas: ["k"], commonMistakes: [], cards: [], checkQuestions: [{ kind: "problem", question: "What comes after 7?", rubric: ["8"] }], tooBig: null };
    store.updateSession(young, { status: "active", assets: { lesson, itemIds: [], models: {}, rejectedPractice: 0 } });
    expect(sessionView(store, store.session(young), false).teach).toBeNull();
    expect(lessonQuestions(store, young)!.questions.map((q) => q.key)).toEqual(["check:0"]);
    const res = await fetch(`${base}/api/sessions/${young}/teach`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ explanation: "You count one, two, three." }) });
    expect(res.status).toBe(409);
  });

  it("opens, reports and closes a link; shows a question's photo, has it read, and forgets it", async () => {
    expect(await (await fetch(`${base}/api/sessions/${sessionId}/phone`)).json()).toEqual({ open: false });
    const link = await (await fetch(`${base}/api/sessions/${sessionId}/phone`, { method: "POST", headers: json, body: "{}" })).json();
    expect(link.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/p\/[\w-]+#[\w-]+$/);
    expect((await fetch(`${base}/api/sessions/nope/phone`)).status).toBe(404);
    // The question's name is written into the address encoded ("check:0" as "check%3A0").
    const photoUrl = `${base}/api/sessions/${sessionId}/phone/photo/${encodeURIComponent("check:0")}`;
    const readUrl = `${base}/api/sessions/${sessionId}/phone/read/${encodeURIComponent("check:0")}`;
    expect((await fetch(photoUrl)).status).toBe(404);
    expect((await fetch(readUrl, { method: "POST", headers: json, body: "{}" })).status).toBe(404);

    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(3000)]);
    expect((await sendPhoto(link.url, "check:0", jpeg)).status).toBe(200);
    const status = await (await fetch(`${base}/api/sessions/${sessionId}/phone`)).json();
    expect(status).toMatchObject({ open: true, connected: true, photos: [{ key: "check:0", bytes: jpeg.length }] });
    const shown = await fetch(`${photoUrl}?at=x`);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/jpeg");
    expect(shown.headers.get("x-content-type-options")).toBe("nosniff");
    expect(shown.headers.get("content-security-policy")).toContain("sandbox");
    expect(Buffer.from(await shown.arrayBuffer()).equals(jpeg)).toBe(true);
    expect((await fetch(photoUrl, { method: "PUT", headers: json, body: "{}" })).status).toBe(405);

    // Read: one call, recorded against this lesson as reading handwriting.
    const read = await (await fetch(readUrl, { method: "POST", headers: json, body: "{}" })).json();
    expect(read).toEqual({ text: "$2 + 2 = 4$", at: status.photos[0].at });
    expect(recorded).toMatchObject([{ sessionId, purpose: "handwriting", role: "tutor", status: "ok" }]);

    // Forgotten only if it is still the photo that was shown; then gone.
    expect((await (await fetch(photoUrl, { method: "DELETE", headers: json, body: JSON.stringify({ at: "another photo" }) })).json()).photos).toHaveLength(1);
    expect((await (await fetch(photoUrl, { method: "DELETE", headers: json, body: JSON.stringify({ at: status.photos[0].at }) })).json()).photos).toEqual([]);
    expect((await fetch(photoUrl)).status).toBe(404);

    // Submit on the phone (PH4): graded through the lesson's own route, saved like an answer given on the computer.
    const { origin, pathname, hash } = new URL(link.url);
    const k = new Uint8Array(Buffer.from(hash.slice(1), "base64url"));
    const nonce = new Uint8Array(randomBytes(24));
    const sealed = nacl.secretbox(new Uint8Array(Buffer.from(JSON.stringify({ dir: "c", op: "submit", key: "check:0", text: "Because the limit looks near a, not at a.", device: "d".repeat(24), seq: Date.now() + 1000 }))), nonce, k);
    const res = await (await fetch(`${origin}${pathname}/x`, { method: "POST", body: JSON.stringify({ n: Buffer.from(nonce).toString("base64url"), c: Buffer.from(sealed).toString("base64url") }) })).json();
    const reply = JSON.parse(Buffer.from(nacl.secretbox.open(new Uint8Array(Buffer.from(res.c, "base64url")), new Uint8Array(Buffer.from(res.n, "base64url")), k)!).toString("utf8"));
    expect(reply).toMatchObject({ ok: true, result: { score: 0.9, correct: null, feedback: "Yes: near a, not at a." } });
    const saved = store.session(sessionId).progress.checks as { index: number; answer: string; score: number }[];
    expect(saved).toMatchObject([{ index: 0, answer: "Because the limit looks near a, not at a.", score: 0.9 }]);
    expect(recorded.some((c) => c.purpose === "grade" && c.sessionId === sessionId)).toBe(true);
    expect((await (await fetch(`${base}/api/sessions/${sessionId}/phone`)).json()).graded).toBe(1);

    expect(await (await fetch(`${base}/api/sessions/${sessionId}/phone`, { method: "DELETE", headers: json, body: "{}" })).json()).toEqual({ open: false });
    await expect(fetch(link.url)).rejects.toThrow();
  });
});

describe("homework from the phone (HW1c)", () => {
  /** Requests as the phone's page seals them, on one link. */
  function client(url: string) {
    const { origin, pathname, hash } = new URL(url);
    const k = new Uint8Array(Buffer.from(hash.slice(1), "base64url"));
    let seq = 0;
    return async (request: Record<string, unknown>) => {
      const nonce = new Uint8Array(randomBytes(24));
      const c = nacl.secretbox(new Uint8Array(Buffer.from(JSON.stringify({ dir: "c", ...request, device: "d".repeat(24), seq: ++seq }))), nonce, k);
      const res = await fetch(`${origin}${pathname}/x`, { method: "POST", body: JSON.stringify({ n: Buffer.from(nonce).toString("base64url"), c: Buffer.from(c).toString("base64url") }) });
      const r = (await res.json()) as { n: string; c: string };
      return JSON.parse(Buffer.from(nacl.secretbox.open(new Uint8Array(Buffer.from(r.c, "base64url")), new Uint8Array(Buffer.from(r.n, "base64url")), k)!).toString("utf8"));
    };
  }
  const jpeg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(n)]);
  const openAt = async (path: string) => (await (await fetch(`${base}${path}/phone`, { method: "POST", headers: json, body: "{}" })).json()) as { url: string };

  it("sends the working on an assignment's questions, by what each asks: a corrected split keeps it with its question", async () => {
    const goalId = store.session(sessionId).goalId;
    const a = addAssignment(store, goalId, { title: "PS1", material: "1. Prove it.\n2. Count them." });
    const [first, second] = a.questionList.map((q) => q.key);
    const phoneCall = client((await openAt(`/api/assignments/${a.id}`)).url);
    const opened = await phoneCall({ op: "open" });
    expect(opened).toMatchObject({ homework: true, title: "PS1", tutor: false, notes: false, questions: [{ key: first, gradable: false }, { key: second, prompt: "**Question 2**\n\nCount them." }] });
    expect(opened.pages).toBeUndefined();
    const photo = jpeg(3000);
    expect(await phoneCall({ op: "photo", key: second, data: photo.toString("base64") })).toMatchObject({ ok: true });
    expect(await phoneCall({ op: "answer", key: first, text: "base case" })).toMatchObject({ ok: true });
    // Nothing is graded, no tutor yet, and no pages on this link.
    expect(await phoneCall({ op: "submit", key: first, text: "x" })).toMatchObject({ error: "unknown_question" });
    expect(await phoneCall({ op: "tutor", data: photo.toString("base64"), text: "?" })).toMatchObject({ error: "unknown" });
    expect(await phoneCall({ op: "page", data: photo.toString("base64") })).toMatchObject({ error: "unknown" });
    // Used on the computer: forgotten there, and only the one that was used.
    const draftUrl = `${base}/api/assignments/${a.id}/phone/draft/${encodeURIComponent(first!)}`;
    const forget = (at: string) => fetch(draftUrl, { method: "DELETE", headers: json, body: JSON.stringify({ at }) }).then((r) => r.json() as Promise<{ drafts: { at: string }[] }>);
    const kept = (await forget("another")).drafts;
    expect(kept).toHaveLength(1);
    expect((await forget(kept[0]!.at)).drafts).toEqual([]);
    expect(await phoneCall({ op: "answer", key: first, text: "base case" })).toMatchObject({ ok: true });
    // Asked for from the computer: a photo is what was asked for.
    await fetch(`${base}/api/assignments/${a.id}/phone/ask/${encodeURIComponent(second!)}`, { method: "POST", headers: json, body: "{}" });
    expect(phone.status(`assignment:${a.id}`)).toMatchObject({ asked: second });
    await phoneCall({ op: "photo", key: second, data: photo.toString("base64") });
    expect(phone.status(`assignment:${a.id}`)).toMatchObject({ asked: null });
    // The first question removed: the second, now first, is still named as it was.
    const fixed = updateAssignment(store, a.id, { questions: [{ label: "2", prompt: "Count them.", working: "" }] });
    expect(fixed.questionList[0]!.key).toBe(second);
    expect(await (await fetch(`${base}/api/assignments/${a.id}/phone`)).json()).toMatchObject({ open: true, photos: [{ key: second }], drafts: [{ key: first, text: "base case" }] });
    expect(Buffer.from(await (await fetch(`${base}/api/assignments/${a.id}/phone/photo/${encodeURIComponent(second!)}`)).arrayBuffer()).equals(photo)).toBe(true);
    // Read, as a lesson's is, billed to the goal.
    pictures.length = 0;
    expect((await fetch(`${base}/api/assignments/${a.id}/phone/read/${encodeURIComponent(second!)}`, { method: "POST", headers: json, body: "{}" })).status).toBe(200);
    expect(recorded.at(-1)).toMatchObject({ purpose: "handwriting", goalId });
    // The same question twice: each its own name.
    const twice = updateAssignment(store, a.id, { questions: [{ label: "1", prompt: "a", working: "" }, { label: "1", prompt: "a", working: "" }] }).questionList;
    expect(twice[0]!.key).not.toBe(twice[1]!.key);
    deleteAssignment(store, a.id);
    expect(await phoneCall({ op: "open" })).toMatchObject({ error: "ended" });
    expect((await fetch(`${base}/api/assignments/999/phone`)).status).toBe(404);
  });

  it("sends an assignment's pages in order, waiting until the computer takes each", async () => {
    const slug = store.getGoal(store.session(sessionId).goalId).slug;
    const path = `/api/goals/${slug}/assignments`;
    const phoneCall = client((await openAt(path)).url);
    expect(await phoneCall({ op: "open" })).toMatchObject({ pages: 0, title: "Learn limits", questions: [], tutor: false, notes: false });
    const pages = Array.from({ length: 13 }, (_, i) => jpeg(200 + i));
    for (const [i, p] of pages.slice(0, 12).entries()) expect(await phoneCall({ op: "page", data: p.toString("base64") })).toMatchObject({ ok: true, pages: i + 1 });
    // So many wait at once: taken, there is room again.
    expect(await phoneCall({ op: "page", data: pages[12]!.toString("base64") })).toMatchObject({ error: "pages_waiting" });
    expect(await phoneCall({ op: "page", data: Buffer.from("not a picture ".repeat(20)).toString("base64") })).toMatchObject({ error: "bad_photo" });
    const status = (await (await fetch(`${base}${path}/phone`)).json()) as { photos: { key: string; at: string; bytes: number }[] };
    expect(status.photos.map((p) => p.bytes)).toEqual(pages.slice(0, 12).map((p) => p.length));
    const one = status.photos[0]!;
    const url = `${base}${path}/phone/photo/${encodeURIComponent(one.key)}`;
    expect(Buffer.from(await (await fetch(url)).arrayBuffer()).equals(pages[0]!)).toBe(true);
    await fetch(url, { method: "DELETE", headers: json, body: JSON.stringify({ at: one.at }) });
    expect(await phoneCall({ op: "page", data: pages[12]!.toString("base64") })).toMatchObject({ ok: true, pages: 13 });
    expect((await fetch(`${base}/api/goals/nope/assignments/phone`)).status).toBe(404);
  });
});

describe("grading from the phone through the gateway's own routes (D152)", () => {
  it("sends the launch's token itself", async () => {
    // A stand-in for the gateway that keeps what it was sent. The tests' own fetch adds their token to a request that
    // has none, so the phone's is a token of its own: only the phone's code can have sent it.
    const own = "phone-own-token-0123456789abcdef0123456789";
    const sent: (string | undefined)[] = [];
    const stand = createServer((req, res) => {
      sent.push(req.headers["x-openmente-token"] as string | undefined);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ actions: { grade: { usd: 0.01 } } }));
    });
    const standBase = `http://127.0.0.1:${await listen(stand, 0)}`;
    setGatewayHost(new URL(standBase).host);
    try {
      await phoneGrading(() => standBase, own).gradeCost();
      expect(sent).toEqual([own]);
    } finally {
      setGatewayHost(new URL(base).host);
      await new Promise((r) => stand.close(r));
    }
  });
  it("asks a worksheet's or a practice page's tutor about a photo at that page's route, with its goal and concept (PT1b)", async () => {
    const asked: { path: string; body: Record<string, unknown> }[] = [];
    const stand = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        asked.push({ path: req.url ?? "", body: JSON.parse(body) });
        res.writeHead(200, { "content-type": "text/event-stream" }).end('event: delta\ndata: {"text":"Check your base case."}\n\nevent: done\ndata: {}\n\n');
      });
    });
    const standBase = `http://127.0.0.1:${await listen(stand, 0)}`;
    setGatewayHost(new URL(standBase).host);
    try {
      const s = store.session(sessionId);
      const conceptId = (s.blueprint as { focus: { conceptId: string } }).focus.conceptId;
      const itemId = store.addItem(conceptId, "general", "short", { type: "short", prompt: "Why?", rubric: ["x"], solution: "y", hints: [], difficulty: 2 }, 2, null);
      const sheet = store.createWorksheet(s.goalId, "Sheet", [itemId]);
      const { tutor } = phoneGrading(() => standBase, TEST_TOKEN, store);
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 1]);
      expect(await tutor(`worksheet:${sheet.id}`, "Is this right?", jpeg, true)).toEqual({ reply: "Check your base case." });
      expect(await tutor(`practice:${conceptId}`, "And this?", jpeg, false)).toEqual({ reply: "Check your base case." });
      expect(asked.map((a) => a.path)).toEqual([`/api/goals/${s.goalId}/practice/ask`, `/api/goals/${s.goalId}/practice/ask`]);
      expect(asked[0]!.body).toEqual({ question: "Is this right?", photo: jpeg.toString("base64") });
      expect(asked[1]!.body).toEqual({ question: "And this?", photo: jpeg.toString("base64"), conceptId });
      await expect(tutor("assessment:a1", "x", jpeg, false)).rejects.toThrow(/no tutor/);
    } finally {
      setGatewayHost(new URL(base).host);
      await new Promise((r) => stand.close(r));
    }
  });
});
