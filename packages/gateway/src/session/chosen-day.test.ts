import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import { Store } from "../state/store.ts";
import { buildBlueprint } from "./blueprint.ts";
import { addLocalDays, chosenConceptForGoalOnDay, localDateOf } from "./chosen-day.ts";
import { Reminders } from "./reminders.ts";

let dir: string;
let store: Store;
const now = new Date("2026-01-05T12:00:00Z"); // Monday in UTC

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "om-chosen-day-"));
  store = new Store(join(dir, "state", "openmente.sqlite"), () => now);
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 60 }] });
});
afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

function goal(mode: "relaxed" | "strict" = "relaxed") {
  const g = store.createGoal({ kind: "competence", statement: "Calculus", weeklyHours: 2, targetLevel: "working", mode, language: "en" });
  const a = store.addConcept(g.id, { title: "Limits", pack: "math", masteryCriteria: "lim", estHours: 1 });
  const b = store.addConcept(g.id, { title: "Derivatives", pack: "math", masteryCriteria: "der", estHours: 1 });
  return { g, a, b };
}

describe("a class chosen for a day (CAL3)", () => {
  it("is offered first in the session blueprint on its day, in place of the roadmap's next one", () => {
    const { g, a, b } = goal();
    expect(buildBlueprint(store, g.id, now).focus?.conceptId).toBe(a);
    store.setChosenDay(b, { date: "2026-01-05" });
    expect(buildBlueprint(store, g.id, now).focus?.conceptId).toBe(b);
  });

  it("goes by the date of the study time being prepared for, not today's, and before its day the roadmap goes on", () => {
    const { g, a, b } = goal();
    store.setChosenDay(b, { date: "2026-01-06" });
    // Monday noon before Monday's 18:00 study time: Monday's class is the roadmap's next, not Tuesday's chosen one.
    expect(buildBlueprint(store, g.id, now).focus?.conceptId).toBe(a);
    // Monday evening after Monday's study time, preparing Tuesday's 18:00 within a day: Tuesday's chosen class.
    store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 2, start: "18:00", minutes: 60 }] });
    expect(buildBlueprint(store, g.id, new Date("2026-01-05T19:00:00Z")).focus?.conceptId).toBe(b);
  });

  it("is not offered when it would still be locked; the roadmap's next lesson is", () => {
    const { g, a, b } = goal();
    store.addPrereq(a, b);
    store.setChosenDay(b, { date: "2026-01-05" });
    expect(chosenConceptForGoalOnDay(store, g.id, "2026-01-05")).toBeNull();
    expect(buildBlueprint(store, g.id, now).focus?.conceptId).toBe(a);
  });

  it("is named in the reminder before its study time", async () => {
    const { g, b } = goal();
    store.setChosenDay(b, { date: "2026-01-05" });
    const sent: { title: string; body: string }[] = [];
    const reminders = new Reminders({
      store,
      config: async () => ConfigSchema.parse({}),
      notify: (r) => sent.push(r),
      now: () => new Date("2026-01-05T17:50:00Z"), // 10 minutes before the Monday 18:00 study time
    });
    const due = await reminders.due();
    expect(due.find((r) => r.title.includes("Lesson at"))?.body).toContain("Up next: Derivatives");
    void g;
  });

  it("clears when the lesson starts", () => {
    const { g, b } = goal();
    store.setChosenDay(b, { date: "2026-01-05" });
    expect(store.chosenDayForConcept(b)?.date).toBe("2026-01-05");
    expect(store.clearChosenDay(b)).toBe(true);
    expect(store.chosenDayForConcept(b)).toBeNull();
  });

  it("knows the learner's local date and adds days across months", () => {
    expect(localDateOf({ timezone: "Asia/Tokyo" }, new Date("2026-01-01T20:00:00Z"))).toBe("2026-01-02");
    expect(addLocalDays("2026-01-31", 1)).toBe("2026-02-01");
  });
});
