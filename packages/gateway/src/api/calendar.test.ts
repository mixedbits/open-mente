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
    const body = (await res.json()) as { preview: { plan: { classes: { conceptId: string; minutes: number | null }[] }; moved: { conceptId: string; fromMinutes: number | null; toMinutes: number | null }[] } };
    expect(body.preview.moved).toContainEqual(expect.objectContaining({ conceptId: a, fromMinutes: 150, toMinutes: 60 }));
    expect(body.preview.plan.classes.find((c) => c.conceptId === a)!.minutes).toBe(60);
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
});
