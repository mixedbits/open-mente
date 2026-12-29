import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { DraftSchema } from "../planner/draft.ts";
import { timeFit } from "../planner/timefit.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";

const DRAFT = DraftSchema.parse({
  summary: "Basics first, then functions.",
  capstone: { description: "Write a small script.", rubric: ["Works", "Readable"] },
  concepts: [
    { key: "vars", title: "Variables", masteryCriteria: "Use ints, strings and lists", estHours: 3, pack: "math" },
    { key: "funcs", title: "Functions", masteryCriteria: "Write functions with parameters", estHours: 3, pack: "math", prereqs: ["vars"] },
    { key: "loops", title: "Loops", masteryCriteria: "Iterate over lists and strings", estHours: 3, pack: "math", prereqs: ["funcs"] },
  ],
  milestones: [{ title: "Python basics", conceptKeys: ["vars", "funcs", "loops"], checkpoint: "Write a test" }],
});

describe("/api/calendar/class (CAL4)", () => {
  let home: string;
  let store: Store;
  let server: Server;
  let base: string;
  let varsId: string;
  const get = (path: string) => fetch(`${base}${path}`, { headers: { "x-openmente-token": TEST_TOKEN } });
  const post = (path: string, body: unknown = {}) =>
    fetch(`${base}${path}`, { method: "POST", headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-calendar-class-"));
    await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
    store = new Store(statePath(home));
    store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }] });
    const g = store.createGoal({ kind: "competence", statement: "Learn Python", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    const tf = timeFit({ studyHours: 10, weeklyHours: 3, deadline: null, profileWeeklyHours: 3 });
    const draft = store.saveDraftPlan(g.id, { draft: DRAFT, timeFit: tf, model: "ollama/test", attempts: 1 });
    store.approvePlan(g.id, draft.id);
    varsId = store.concepts(g.id)[0]!.id;
    const streamer: Streamer = {
      streamSimple: () =>
        (async function* (): AsyncGenerator<StreamEvent> {
          yield {
            type: "text_delta",
            delta: JSON.stringify({
              masteryCriteria: "Use variables for one lesson",
              estHours: 1,
              leftOut: "Types beyond numbers",
              secondClass: { title: "Types in depth", masteryCriteria: "Use lists and dicts", estHours: 2 },
            }),
          };
          yield { type: "done", reason: "stop" };
        })(),
    };
    server = createGateway({ token: TEST_TOKEN, home, store, streamer });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    store.close();
    await rm(home, { recursive: true, force: true });
  });

  it("shows what the class teaches, its hours and time, and asks the tutor to fit goals without keeping them", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const future = addDays(today, 7);
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'exam', 'Past quiz', ?, ?)", store.getGoal("learn-python").id, addDays(today, -2), JSON.stringify([varsId]));
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'exam', 'Midterm', ?, ?)", store.getGoal("learn-python").id, future, JSON.stringify([varsId]));
    const res = await get(`/api/calendar/class/${varsId}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      class: { title: string; estHours: number; masteryCriteria: string };
      time: { minutes: number; availableMinutes: number; days: { date: string; minutes: number }[]; neededFor: { title: string; date: string }[] } | null;
      fit: { model: string } | null;
      undo: unknown;
    };
    expect(body.class).toMatchObject({ title: "Variables", estHours: 3, masteryCriteria: "Use ints, strings and lists" });
    // Time stops at the future exam; a passed date is left out.
    expect(body.time?.neededFor.map((n) => n.title)).toEqual(["Midterm"]);
    expect(body.time?.availableMinutes).toBe(body.time!.days.filter((d) => d.date <= future).reduce((sum, d) => sum + d.minutes, 0));
    expect(body.time?.availableMinutes).toBeGreaterThan(0);
    expect(body.fit?.model).toBeTruthy();
    expect(body.undo).toBeNull();

    const fit = await post(`/api/calendar/class/${varsId}/fit`, {});
    expect(fit.status).toBe(200);
    const proposal = (await fit.json()) as { proposal: { masteryCriteria: string; estHours: number; secondClass: { title: string } | null } };
    expect(proposal.proposal).toMatchObject({ masteryCriteria: "Use variables for one lesson", estHours: 1, secondClass: { title: "Types in depth" } });
    // Nothing changed until agreed.
    expect(store.concepts(store.getGoal("learn-python").id)[0]!.masteryCriteria).toBe("Use ints, strings and lists");
  });

  it("keeps a manual change or a fit with a second class, and undoes it", async () => {
    const applied = await post(`/api/calendar/class/${varsId}/apply`, {
      masteryCriteria: "Use numbers and text",
      estHours: 1,
      lessonLength: "short",
      secondClass: { title: "Collections", masteryCriteria: "Use lists and dictionaries", estHours: 2 },
    });
    expect(applied.status).toBe(200);
    const g = store.getGoal("learn-python");
    expect(store.concepts(g.id).find((c) => c.id === varsId)).toMatchObject({ masteryCriteria: "Use numbers and text", estHours: 1, lessonLength: "short" });
    expect(store.concepts(g.id).some((c) => c.title === "Collections")).toBe(true);
    const details = (await (await get(`/api/calendar/class/${varsId}`)).json()) as { undo: { previousMasteryCriteria: string } | null };
    expect(details.undo?.previousMasteryCriteria).toBe("Use ints, strings and lists");

    const undo = await post(`/api/calendar/class/${varsId}/undo`, {});
    expect(undo.status).toBe(200);
    expect(store.concepts(g.id).find((c) => c.id === varsId)).toMatchObject({ masteryCriteria: "Use ints, strings and lists", estHours: 3, lessonLength: null });
    expect(store.concepts(g.id).some((c) => c.title === "Collections")).toBe(false);
  });
});
