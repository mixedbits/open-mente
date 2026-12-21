import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { addSource, listSources, SourceInputSchema } from "../library/library.ts";
import { getSnapshot, type Fetch } from "../library/reader.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { onePdfOn } from "./resources.ts";

const ARTICLE = `<html><head><title>Graph theory notes</title></head><body><article><h1>Graph theory notes</h1>${"<p>A graph is a set of vertices joined by edges, and many questions about networks are questions about graphs. </p>".repeat(12)}</article></body></html>`;
/** A course site's page around its one reading (as a resource page of a course site is), with links to other things. */
const AROUND_PDF = `<html><body><nav><a href="/">Home</a> <a href="/syllabus">Syllabus</a> <a href="https://other.test/x.pdf">elsewhere</a></nav><main><h1>Chapter 1</h1><a href="/files/chap01.pdf">Download file</a></main></body></html>`;
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);

/** The web as these tests see it: each address and what it answers. */
const web: Fetch = async (url) => {
  const page = (body: string | Uint8Array, type: string, status = 200) => new Response(body as BodyInit, { status, headers: { "content-type": type } });
  if (url === "https://course.test/notes/graphs") return page(ARTICLE, "text/html; charset=utf-8");
  if (url === "https://course.test/resources/chap01/") return page(AROUND_PDF, "text/html");
  if (url === "https://course.test/files/chap01.pdf") return page(PDF, "application/pdf");
  if (url === "https://lms.test/private") return page("Sign in", "text/html", 403);
  return page("Not found", "text/html", 404);
};

describe("onePdfOn", () => {
  it("finds the one PDF on a page's own site, and none when there are several", () => {
    expect(onePdfOn(AROUND_PDF, "https://course.test/resources/chap01/")).toBe("https://course.test/files/chap01.pdf");
    expect(onePdfOn(`${AROUND_PDF}<a href="/files/chap02.pdf">next</a>`, "https://course.test/resources/chap01/")).toBeNull();
    expect(onePdfOn(ARTICLE, "https://course.test/notes/graphs")).toBeNull();
  });
});

describe("a course's resources from its CSV (SC2a)", () => {
  let home: string;
  let store: Store;
  let server: Server;
  let base: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-course-res-"));
    await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
    store = new Store(statePath(home));
    server = createGateway({ token: TEST_TOKEN, home, store, fetchPage: web, streamer: { streamSimple: () => { throw new Error("no model is called"); } } });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    store.close();
    await rm(home, { recursive: true, force: true });
  });
  const post = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  async function approvedCourse() {
    const goal = store.createGoal({ kind: "course", statement: "Discrete mathematics", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const lesson = (title: string, resources: string[]) => ({ title, ref: title, description: null, resources });
    const outline = {
      groups: [
        {
          title: "Week 1",
          lessons: [lesson("Propositions", ["https://course.test/resources/chap01/"]), lesson("Graphs", ["https://course.test/notes/graphs", "week1-slides.pdf"]), lesson("Private notes", ["https://lms.test/private"]), lesson("No reading", [])],
        },
      ],
    };
    const { plan } = await (await post(`/api/goals/${goal.slug}/plan/outline`, outline)).json();
    expect((await post(`/api/goals/${goal.slug}/plan/${plan.id}/approve`)).status).toBe(200);
    const { resources } = await (await fetch(`${base}/api/goals/${goal.slug}/course-resources`)).json();
    return { goal, resources: resources as { id: number; lesson: string; address: string; kind: string; site: string | null; status: string; problem: string | null }[] };
  }

  it("waits to be downloaded once the roadmap is approved, in the CSV's order, each for its lesson", async () => {
    const { resources } = await approvedCourse();
    expect(resources.map((r) => [r.lesson, r.kind, r.site, r.status])).toEqual([
      ["Propositions", "link", "course.test", "waiting"],
      ["Graphs", "link", "course.test", "waiting"],
      ["Graphs", "file", null, "waiting"],
      ["Private notes", "link", "lms.test", "waiting"],
    ]);
    expect(resources[2]!.problem).toBe("A file, not a link: add it.");
  });

  it("keeps a page as research keeps one, attached to its lesson; a sign-in waits for the file", async () => {
    const { goal, resources } = await approvedCourse();
    const kept = await (await post(`/api/course-resources/${resources[1]!.id}/download`)).json();
    expect(kept.resource).toMatchObject({ status: "kept", problem: null });
    const source = listSources(store, goal.id).find((s) => s.id === kept.resource.sourceId)!;
    expect(source.title).toBe("Graph theory notes");
    expect(source.concepts.map((c) => c.conceptId)).toEqual([kept.resource.conceptId]);
    expect(getSnapshot(store, source.id)?.words).toBeGreaterThan(100);

    const refused = await (await post(`/api/course-resources/${resources[3]!.id}/download`)).json();
    expect(refused.resource).toMatchObject({ status: "failed", problem: "It needs a sign-in, or blocks downloads: add the file." });
    expect((await post(`/api/course-resources/${resources[2]!.id}/download`)).status).toBe(400);
  });

  it("hands back the PDF a course site's page is around, and keeps the text the page read from it", async () => {
    const { goal, resources } = await approvedCourse();
    const res = await post(`/api/course-resources/${resources[0]!.id}/download`);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(decodeURI(res.headers.get("x-resource-url")!)).toBe("https://course.test/files/chap01.pdf");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF);

    const text = "A proposition is a statement that is either true or false. ".repeat(10);
    const kept = await (await post(`/api/course-resources/${resources[0]!.id}/text`, { title: "Chapter 1: Propositions", text, url: "https://course.test/files/chap01.pdf" })).json();
    expect(kept.resource.status).toBe("kept");
    const source = listSources(store, goal.id).find((s) => s.id === kept.resource.sourceId)!;
    expect(source).toMatchObject({ title: "Chapter 1: Propositions", url: "https://course.test/files/chap01.pdf" });
    expect(source.excerpt).toBe(text.trim());
    expect(getSnapshot(store, source.id)?.via).toBe("paste");
    // The added file, for a resource named by its file: the same.
    const file = await (await post(`/api/course-resources/${resources[2]!.id}/text`, { title: "week1-slides", text, url: null })).json();
    expect(file.resource.status).toBe("kept");
  });

  it("keeps the text in a source the tutor suggested with the same link, confirmed, with its copy to read", async () => {
    const { goal, resources } = await approvedCourse();
    const suggested = addSource(store, goal.id, SourceInputSchema.parse({ kind: "paper", title: "Chapter 1", url: "https://course.test/files/chap01.pdf", concepts: [] }), "suggested");
    const text = "A proposition is a statement that is either true or false. ".repeat(10);
    const kept = await (await post(`/api/course-resources/${resources[0]!.id}/text`, { title: "Chapter 1: Propositions", text, url: "https://course.test/files/chap01.pdf" })).json();
    expect(kept.resource).toMatchObject({ status: "kept", sourceId: suggested.id });
    expect(listSources(store, goal.id).find((s) => s.id === suggested.id)?.status).toBe("active");
    expect(getSnapshot(store, suggested.id)?.via).toBe("paste");
  });

  it("marks a PDF the page couldn't read, for its file to be added, and leaves a kept one kept", async () => {
    const { resources } = await approvedCourse();
    const failed = await (await post(`/api/course-resources/${resources[0]!.id}/failed`, { problem: "That PDF is password-protected." })).json();
    expect(failed.resource).toMatchObject({ status: "failed", problem: "That PDF is password-protected." });
    const text = "A proposition is a statement that is either true or false. ".repeat(10);
    expect((await (await post(`/api/course-resources/${resources[0]!.id}/text`, { title: "Chapter 1", text, url: null })).json()).resource.status).toBe("kept");
    expect((await (await post(`/api/course-resources/${resources[0]!.id}/failed`, { problem: "Again." })).json()).resource.status).toBe("kept");
  });

  it("isn't queued for a planner's draft, and starts again when the roadmap is approved again", async () => {
    const { goal } = await approvedCourse();
    expect((await post(`/api/goals/${goal.slug}/plan/reopen`)).status).toBe(200);
    expect(store.db.get<{ n: number }>("SELECT count(*) AS n FROM course_resources WHERE goal_id = ?", goal.id)!.n).toBe(0);
    const plan = store.currentPlan(goal.id)!;
    expect((await post(`/api/goals/${goal.slug}/plan/${plan.id}/approve`)).status).toBe(200);
    expect(store.db.get<{ n: number }>("SELECT count(*) AS n FROM course_resources WHERE goal_id = ?", goal.id)!.n).toBe(4);
  });
});
