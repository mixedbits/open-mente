import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";

describe("/api/calendar (CAL1)", () => {
  let home: string;
  let store: Store;
  let server: Server;
  let base: string;

  const get = (path: string) => fetch(`${base}${path}`, { headers: { "x-openmente-token": TEST_TOKEN } });
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: "POST", headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
  const send = (method: "PUT" | "DELETE", path: string, body: unknown = {}) =>
    fetch(`${base}${path}`, { method, headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
  const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
  const nextDay = (from: string, weekdays: number[]) => {
    for (let i = 0; i < 10; i++) {
      const d = addDays(from, i);
      if (weekdays.includes(weekdayOf(d))) return d;
    }
    throw new Error("no such weekday");
  };

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-calendar-api-"));
    store = new Store(statePath(home));
    store.saveProfile({ name: "Ada", language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }, { weekday: 5, start: "18:00", minutes: 60 }] });
    server = createGateway({ token: TEST_TOKEN, home, store, streamer: { streamSimple: () => (async function* () {})() } as never });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    store.close();
    await rm(home, { recursive: true, force: true });
  });

  function setup() {
    const goal = store.createGoal({ kind: "course", statement: "Physics", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en", deadline: "2030-01-01" });
    const a = store.addConcept(goal.id, { title: "Kinematics", pack: "math", masteryCriteria: "Solve motion problems", estHours: 2 });
    const b = store.addConcept(goal.id, { title: "Dynamics", pack: "math", masteryCriteria: "Apply forces", estHours: 2 });
    store.addPrereq(a, b);
    return { goal, a, b };
  }

  it("lists the planned classes, given dates and issues in a range of days", async () => {
    const { a } = setup();
    const res = await get("/api/calendar?from=2020-01-01&to=2099-12-31");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { from: string; to: string; calendar: { timezone: string; classes: { conceptId: string; status: string }[]; events: { kind: string; date: string }[]; issues: unknown[] } };
    expect(body.from).toBe("2020-01-01");
    expect(body.to).toBe("2099-12-31");
    expect(body.calendar.timezone).toBe("UTC");
    expect(body.calendar.classes.filter((c) => c.status === "planned").map((c) => c.conceptId)).toEqual([a, expect.any(String)]);
    expect(body.calendar.events).toContainEqual(expect.objectContaining({ kind: "deadline", date: "2030-01-01" }));
    expect(Array.isArray(body.calendar.issues)).toBe(true);
  });

  it("previews a change and says which classes would move, without keeping it", async () => {
    const { a } = setup();
    const res = await post("/api/calendar/preview", { from: "2020-01-01", to: "2099-12-31", changes: { hours: { [a]: 0.5 } } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { preview: { plan: { classes: { conceptId: string; minutes: number | null }[] }; moved: { conceptId: string; fromMinutes: number | null; toMinutes: number | null }[]; breaks: unknown[] } };
    expect(body.preview.moved).toContainEqual(expect.objectContaining({ conceptId: a, fromMinutes: 150, toMinutes: 38 }));
    expect(body.preview.plan.classes.find((c) => c.conceptId === a)!.minutes).toBe(38);
    expect(Array.isArray(body.preview.breaks)).toBe(true);
    // The stored plan is as it was.
    const after = await get("/api/calendar?from=2020-01-01&to=2099-12-31");
    const stored = (await after.json()) as { calendar: { classes: { conceptId: string; minutes: number | null }[] } };
    expect(stored.calendar.classes.find((c) => c.conceptId === a)!.minutes).toBe(150);
  });

  it("refuses an invalid date or a range running backwards", async () => {
    expect((await get("/api/calendar?from=not-a-day")).status).toBe(400);
    expect((await get("/api/calendar?from=2026-02-10&to=2026-02-01")).status).toBe(400);
    const bad = await post("/api/calendar/preview", { from: "2026-02-01", to: "2026-02-10", changes: {} });
    expect(bad.status).toBe(200); // no change is a valid (empty) what-if
  });

  it("keeps a class's chosen day, asks time and length on a day with no study time, and lets it go", async () => {
    const { a } = setup();
    const today = new Date().toISOString().slice(0, 10);
    const slotDay = nextDay(today, [1, 3, 5]);
    const put = await send("PUT", "/api/calendar/chosen", { conceptId: a, date: slotDay });
    expect(put.status).toBe(200);
    let body = (await (await get(`/api/calendar?from=${today}&to=${addDays(slotDay, 40)}`)).json()) as { calendar: { classes: { conceptId: string; chosen?: { date: string }; days: { date: string }[] }[] } };
    expect(body.calendar.classes.find((c) => c.conceptId === a)!.chosen).toEqual({ date: slotDay });
    expect(body.calendar.classes.find((c) => c.conceptId === a)!.days[0]!.date).toBe(slotDay);

    // A day with no study time needs a start time and a length.
    const freeDay = nextDay(addDays(today, 1), [0, 2, 4, 6]);
    expect((await send("PUT", "/api/calendar/chosen", { conceptId: a, date: freeDay })).status).toBe(400);
    expect((await send("PUT", "/api/calendar/chosen", { conceptId: a, date: freeDay, start: "10:00" })).status).toBe(400);
    expect((await send("PUT", "/api/calendar/chosen", { conceptId: a, date: freeDay, start: "10:00", minutes: 90 })).status).toBe(200);
    body = (await (await get(`/api/calendar?from=${today}&to=${addDays(freeDay, 40)}`)).json()) as typeof body;
    expect(body.calendar.classes.find((c) => c.conceptId === a)!.chosen).toEqual({ date: freeDay, start: "10:00", minutes: 90 });

    // Plan it for me: the chosen day is let go.
    expect((await send("DELETE", `/api/calendar/chosen/${a}`)).status).toBe(200);
    body = (await (await get(`/api/calendar?from=${today}&to=${addDays(freeDay, 40)}`)).json()) as typeof body;
    expect(body.calendar.classes.find((c) => c.conceptId === a)!.chosen).toBeUndefined();
  });

  it("keeps a chosen start and length on a day that also has study times", async () => {
    const { a } = setup();
    const today = new Date().toISOString().slice(0, 10);
    const slotDay = nextDay(addDays(today, 1), [1, 3, 5]);
    const put = await send("PUT", "/api/calendar/chosen", { conceptId: a, date: slotDay, start: "19:30", minutes: 45 });
    expect(put.status).toBe(200);
    const res = await get(`/api/calendar?from=${today}&to=${addDays(slotDay, 40)}`);
    const body = (await res.json()) as { calendar: { classes: { conceptId: string; chosen?: { date: string; start?: string; minutes?: number }; days: { date: string; start: string; minutes: number }[] }[] } };
    const cls = body.calendar.classes.find((c) => c.conceptId === a)!;
    expect(cls.chosen).toEqual({ date: slotDay, start: "19:30", minutes: 45 });
    expect(cls.days[0]).toEqual({ date: slotDay, start: "19:30", minutes: 45 });
    // Both or neither, and valid time and length, on a study day too.
    expect((await send("PUT", "/api/calendar/chosen", { conceptId: a, date: slotDay, start: "19:30" })).status).toBe(400);
    expect((await send("PUT", "/api/calendar/chosen", { conceptId: a, date: slotDay, minutes: 45 })).status).toBe(400);
    expect((await send("PUT", "/api/calendar/chosen", { conceptId: a, date: slotDay, start: "25:00", minutes: 45 })).status).toBe(400);
    expect((await send("PUT", "/api/calendar/chosen", { conceptId: a, date: slotDay, start: "19:30", minutes: 4 })).status).toBe(400);
  });

  it("applies the same chosen-day validation rules to preview changes as PUT", async () => {
    const { a } = setup();
    const today = new Date().toISOString().slice(0, 10);
    const slotDay = nextDay(addDays(today, 1), [1, 3, 5]);
    const freeDay = nextDay(addDays(today, 1), [0, 2, 4, 6]);
    const preview = (chosen: Record<string, unknown>) => post("/api/calendar/preview", { changes: { chosen } });
    // Start and minutes go together, on a study day too.
    expect((await preview({ [a]: { date: slotDay, start: "19:30" } })).status).toBe(400);
    expect((await preview({ [a]: { date: slotDay, minutes: 45 } })).status).toBe(400);
    expect((await preview({ [a]: { date: slotDay, start: "25:00", minutes: 45 } })).status).toBe(400);
    expect((await preview({ [a]: { date: slotDay, start: "19:30", minutes: 4 } })).status).toBe(400);
    // A day with no study time needs a start and a length.
    expect((await preview({ [a]: { date: freeDay } })).status).toBe(400);
    expect((await preview({ [a]: { date: freeDay, start: "10:00" } })).status).toBe(400);
    expect((await preview({ [a]: { date: freeDay, minutes: 90 } })).status).toBe(400);
    // Past days are refused like PUT.
    expect((await preview({ [a]: { date: addDays(today, -1), start: "10:00", minutes: 90 } })).status).toBe(400);
    expect((await preview({ [a]: { date: slotDay } })).status).toBe(200);
    expect((await preview({ [a]: { date: freeDay, start: "10:00", minutes: 90 } })).status).toBe(200);
    expect((await preview({ [a]: null })).status).toBe(200);
  });

  it("refuses a strict goal's move before what the class builds on ends", async () => {
    const g = store.createGoal({ kind: "competence", statement: "Strict", weeklyHours: 1, targetLevel: "working", mode: "strict", language: "en" });
    const a = store.addConcept(g.id, { title: "A", pack: "math", masteryCriteria: "a", estHours: 4 });
    const b = store.addConcept(g.id, { title: "B", pack: "math", masteryCriteria: "b", estHours: 1 });
    store.addPrereq(a, b);
    const today = new Date().toISOString().slice(0, 10);
    const firstSlot = nextDay(addDays(today, 1), [1, 3, 5]);
    const res = await send("PUT", "/api/calendar/chosen", { conceptId: b, date: firstSlot });
    expect(res.status).toBe(409);
    expect(store.chosenDayForConcept(b)).toBeNull();
  });

  it("shares study time by course: previews when each is done, keeps both together, and pauses one (CAL14)", async () => {
    const { goal } = setup();
    const other = store.createGoal({ kind: "course", statement: "History", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    for (const title of ["Rome", "Greece", "Egypt"]) store.addConcept(other.id, { title, pack: "general", masteryCriteria: `Explain ${title}`, estHours: 4 });
    type Load = { goalId: string; weeklyHours: number; paused: boolean; finish: string | null; late: number };
    const now = (await (await get("/api/study-plan")).json()) as { slots: unknown[]; courses: Load[] };
    expect(now.slots).toHaveLength(3);
    expect(now.courses.map((c) => [c.goalId, c.weeklyHours, c.paused])).toEqual([[goal.id, 3, false], [other.id, 2, false]]);

    const slots = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "18:00", minutes: 120 }));
    const change = { slots, courses: [{ goalId: goal.id, hours: 3 }, { goalId: other.id, hours: 7 }] };
    const preview = (await (await post("/api/study-plan/preview", change)).json()) as { courses: Load[] };
    const before = now.courses[1]!.finish!;
    expect(preview.courses[1]!.finish! < before).toBe(true);
    expect(store.getGoal(other.id).weeklyHours).toBe(2);
    expect(store.currentLearner()!.slots).toHaveLength(3);

    expect((await send("PUT", "/api/study-plan", change)).status).toBe(200);
    expect(store.getGoal(other.id).weeklyHours).toBe(7);
    expect(store.currentLearner()!.slots).toHaveLength(5);

    // Paused: off the calendar and still in the list to resume, with its hours kept.
    expect((await send("PUT", "/api/study-plan", { slots, courses: [{ goalId: other.id, hours: 0 }] })).status).toBe(200);
    expect(store.getGoal(other.id)).toMatchObject({ status: "paused", weeklyHours: 7 });
    const paused = (await (await get("/api/study-plan")).json()) as { courses: Load[] };
    expect(paused.courses[1]).toMatchObject({ goalId: other.id, paused: true, weeklyHours: 7, finish: null });
    const resumed = (await (await post("/api/study-plan/preview", { slots, courses: [{ goalId: other.id, hours: 5 }] })).json()) as { courses: Load[] };
    expect(resumed.courses[1]).toMatchObject({ paused: false, weeklyHours: 5, finish: expect.any(String) });
    // A sub-goal made while it is paused is paused too.
    expect(store.createSubgoal(store.concepts(other.id)[0]!.id, null).status).toBe("paused");
  });

  it("refuses a study plan with no study times or somebody else's course (CAL14)", async () => {
    const { goal } = setup();
    const me = store.currentLearner()!;
    expect((await send("PUT", "/api/study-plan", { slots: [], courses: [] })).status).toBe(400);
    store.addLearner({ name: "Bo", language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 60 }] });
    const res = await send("PUT", "/api/study-plan", { slots: me.slots, courses: [{ goalId: goal.id, hours: 9 }] });
    expect(res.status).toBe(404);
    expect(store.getGoal(goal.id).weeklyHours).toBe(3);
  });
});
