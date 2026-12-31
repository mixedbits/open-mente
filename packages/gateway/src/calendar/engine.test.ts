import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addAssignment } from "../homework/assignments.ts";
import { Store, type GoalInput, type Profile, type Slot } from "../state/store.ts";
import { calendarInRange, planCalendar, previewCalendar } from "./engine.ts";

let dir: string;
let store: Store;
let clock: Date;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "om-calendar-"));
  clock = new Date("2026-01-05T12:00:00Z"); // Monday morning, UTC
  store = new Store(join(dir, "state", "openmente.sqlite"), () => clock);
});
afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

function profile(slots: Slot[], timezone = "UTC"): void {
  const p: Profile = { name: "Ada", language: "en", timezone, slots };
  store.saveProfile(p);
}

function goal(statement: string, over: Partial<GoalInput> = {}) {
  return store.createGoal({
    kind: "course",
    statement,
    weeklyHours: 3,
    targetLevel: "working",
    mode: "relaxed",
    language: "en",
    ...over,
  });
}

function concept(goalId: string, title: string, estHours: number, extra: { pack?: string; masteryCriteria?: string } = {}): string {
  return store.addConcept(goalId, { title, pack: extra.pack ?? "math", masteryCriteria: extra.masteryCriteria ?? `Master ${title}`, estHours });
}

function proficient(conceptId: string): void {
  for (let i = 0; i < 4; i++) store.recordEvidence(conceptId, { kind: "problem", score: 1, grader: "deterministic" });
}

describe("the scheduling engine (CAL1)", () => {
  it("plans every class ahead in roadmap order, with practice overhead, across study times", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }, { weekday: 5, start: "18:00", minutes: 60 }]);
    const g = goal("Algebra", { weeklyHours: 3 });
    const a = concept(g.id, "Sets", 1); // 1h * 1.25 = 75 min
    const b = concept(g.id, "Functions", 1);
    const c = concept(g.id, "Polynomials", 2); // 150 min
    store.addPrereq(a, b);
    store.addPrereq(b, c);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const planned = plan.classes.filter((x) => x.status === "planned");
    expect(planned.map((x) => x.title)).toEqual(["Sets", "Functions", "Polynomials"]);
    const byTitle = new Map(planned.map((x) => [x.title, x]));
    expect(byTitle.get("Sets")!.minutes).toBe(75);
    expect(byTitle.get("Polynomials")!.minutes).toBe(150);
    expect(byTitle.get("Sets")!.days).toEqual([
      { date: "2026-01-05", start: "18:00", minutes: 60 },
      { date: "2026-01-07", start: "18:00", minutes: 15 },
    ]);
    expect(byTitle.get("Functions")!.days[0]).toEqual({ date: "2026-01-07", start: "18:15", minutes: 45 });
    expect(byTitle.get("Polynomials")!.days.at(-1)).toEqual({ date: "2026-01-14", start: "18:00", minutes: 60 });
    // Each class starts after the one it builds on ends.
    const last = (id: string) => byTitle.get(id)!.days.at(-1)!;
    expect(last("Sets").date <= byTitle.get("Functions")!.days[0]!.date).toBe(true);
    expect(last("Functions").date <= byTitle.get("Polynomials")!.days[0]!.date).toBe(true);
    expect(plan.issues.filter((i) => i.kind === "late_class")).toEqual([]);
    // Same input, same answer.
    expect(planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") })).toEqual(plan);
  });

  it("skips optional, proficient and sameAs lessons; subtracts time studied and always gives at least one study time", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 30 }]);
    const g = goal("Geometry", { weeklyHours: 3 });
    const done = concept(g.id, "Angles", 1);
    const optional = concept(g.id, "Origami", 1);
    const studied = concept(g.id, "Triangles", 1); // 75 min, 50 already studied -> 25, but at least one 30-min study time
    proficient(done);
    store.lowerTarget(g.id, "familiar", null, [optional]);
    // A started session on Triangles: 50 minutes studied before now.
    const sid = store.createSession(g.id, "h", { minutes: 50, focus: { conceptId: studied, title: "Triangles" } });
    store.db.run("UPDATE sessions SET status = 'done', started_at = ?, ended_at = ? WHERE id = ?", "2026-01-03T10:00:00.000Z", "2026-01-03T10:50:00.000Z", sid);
    // A class whose whole time was already studied still gets at least one minute.
    const tiny = concept(g.id, "Points", 0.1); // 7.5 -> 8 min
    const sid2 = store.createSession(g.id, "h", { minutes: 30, focus: { conceptId: tiny, title: "Points" } });
    store.db.run("UPDATE sessions SET status = 'done', started_at = ?, ended_at = ? WHERE id = ?", "2026-01-02T11:00:00.000Z", "2026-01-02T11:30:00.000Z", sid2);
    // A small class keeps its own estimate (7.5 -> 8 min), not the 30-minute study time.
    const small = concept(g.id, "Segments", 0.1);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    expect(plan.classes.some((c) => c.conceptId === done || c.conceptId === optional)).toBe(false);
    const studiedClass = plan.classes.find((c) => c.conceptId === studied && c.status === "planned")!;
    expect(studiedClass.minutes).toBe(25);
    const tinyClass = plan.classes.find((c) => c.conceptId === tiny && c.status === "planned")!;
    expect(tinyClass.minutes).toBe(1); // its whole time was already studied
    const smallClass = plan.classes.find((c) => c.conceptId === small && c.status === "planned")!;
    expect(smallClass.minutes).toBe(8);
    // The sessions themselves are on the days they were studied.
    const history = plan.classes.filter((c) => c.status === "studied");
    expect(history.map((c) => [c.conceptId, c.days[0]!.date, c.minutes])).toEqual([
      [tiny, "2026-01-02", 30],
      [studied, "2026-01-03", 50],
    ]);
  });

  it("shows a course homework once by its editable due date, with exams and deadlines, and flags what is late", () => {
    profile([{ weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("History", { weeklyHours: 2, deadline: "2026-01-10" });
    const h1 = concept(g.id, "Ancient", 1);
    const h2 = concept(g.id, "Medieval", 1);
    store.addPrereq(h1, h2);
    const assignment = addAssignment(store, g.id, { title: "Essay", due: "2026-01-12", conceptId: h1, material: "1. Write it." });
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids, assignment_id) VALUES (?, 'due', ?, ?, ?, ?)", g.id, "Essay", "2026-01-09", JSON.stringify([h1]), assignment.id);
    store.db.run("INSERT INTO external_events (goal_id, kind, title, at, scope_concept_ids) VALUES (?, 'exam', ?, ?, ?)", g.id, "Midterm", "2026-01-10", JSON.stringify([h1]));

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    // The course homework is shown once, with the assignment's (editable) date rather than the event's stale one.
    expect(plan.events.filter((e) => e.kind === "homework")).toMatchObject([{ id: `homework:${assignment.id}`, date: "2026-01-12", title: "Essay" }]);
    expect(plan.events.filter((e) => e.kind === "due")).toEqual([]);
    expect(plan.events.filter((e) => e.kind === "exam")).toMatchObject([{ date: "2026-01-10", title: "Midterm" }]);
    expect(plan.events.filter((e) => e.kind === "deadline")).toMatchObject([{ date: "2026-01-10", title: "History" }]);

    const planned = plan.classes.filter((c) => c.status === "planned");
    const one = planned.find((c) => c.conceptId === h1)!;
    const two = planned.find((c) => c.conceptId === h2)!;
    expect(one.days.at(-1)!.date).toBe("2026-01-14");
    expect(one.late.map((m) => [m.kind, m.title, m.date, m.daysLate])).toEqual([
      ["due", "Essay", "2026-01-12", 2],
      ["exam", "Midterm", "2026-01-10", 4],
      ["deadline", "History", "2026-01-10", 4],
    ]);
    expect(two.late).toMatchObject([{ kind: "deadline", date: "2026-01-10", daysLate: 11 }]);
    const issues = plan.issues.filter((i) => i.kind === "late_class");
    expect(issues).toHaveLength(4);
    expect(issues[0]!.ways.map((w) => w.kind)).toEqual(["more_study_time", "move_class", "less_in_lesson"]);
    // Shortening Medieval cannot beat the deadline it misses because Cells still comes first.
    const medievalLate = issues.find((i) => i.conceptId === h2 && i.neededFor?.kind === "deadline")!;
    expect(medievalLate.ways.some((w) => w.kind === "less_in_lesson")).toBe(false);
  });

  it("gives a goal at risk of missing a date study times before another, and waits for prerequisites", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 5, start: "18:00", minutes: 60 }]);
    const urgent = goal("Urgent", { weeklyHours: 1, deadline: "2026-01-10" });
    const u1 = concept(urgent.id, "U1", 1);
    const u2 = concept(urgent.id, "U2", 1);
    store.addPrereq(u1, u2);
    const other = goal("Other", { weeklyHours: 2 });
    concept(other.id, "O1", 1);
    concept(other.id, "O2", 1);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const planned = plan.classes.filter((c) => c.status === "planned");
    const first = (title: string) => planned.find((c) => c.title === title)!;
    // Urgent would miss its deadline at its weekly hours, so it gets Monday and Friday even though Other is behind more.
    expect(first("U1").days[0]!.date).toBe("2026-01-05");
    expect(first("U2").days[0]!.date).toBe("2026-01-09");
    expect(first("O1").days[0]!.date).toBe("2026-01-12");
    // U2 is never placed before U1 is planned to end.
    const u1End = first("U1").days.at(-1)!;
    expect(first("U2").days[0]!.date >= u1End.date).toBe(true);
    expect(plan.issues.some((i) => i.kind === "late_class")).toBe(true);
  });

  it("fills the study time when the courses' hours add up to it (CAL14)", () => {
    // Two courses at 2.5 h share five 1-hour study times: the third hour of each is a half hour, not left free.
    profile([1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "18:00", minutes: 60 })));
    for (const name of ["Algebra", "Biology"]) {
      const g = goal(name, { weeklyHours: 2.5 });
      concept(g.id, `${name} 1`, 40);
    }
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const week = plan.classes.map((c) => c.days.filter((d) => d.date <= "2026-01-10").reduce((sum, d) => sum + d.minutes, 0));
    expect(week).toEqual([150, 150]);
  });

  it("doesn't hold up a course on what is studied in a paused one (CAL14)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const a = goal("Algebra");
    const x = concept(a.id, "Sets", 0.5);
    const b = goal("Biology", { weeklyHours: 1 });
    const x2 = concept(b.id, "Sets too", 0.5);
    const y = concept(b.id, "Genes", 0.5);
    store.addPrereq(x2, y);
    store.linkSameAs(x2, x);
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z"), changes: { courses: { [a.id]: 0 } } });
    expect(plan.classes.map((c) => [c.title, c.days.length])).toEqual([["Genes", 1]]);
    expect(plan.issues).toEqual([]);
  });

  it("pauses a course with its sub-goals when tried at 0 hours (CAL14)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Algebra");
    concept(g.id, "Sets", 1);
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z"), changes: { courses: { [g.id]: 0 } } });
    expect(plan.classes).toEqual([]);
    expect(planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") }).classes).toHaveLength(1);
  });

  it("keeps a goal with no date at risk to its weekly hours, and lets a study time stay free", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 5, start: "18:00", minutes: 60 }]);
    const g = goal("Poetry", { weeklyHours: 1 });
    concept(g.id, "Meter", 1);
    concept(g.id, "Rhyme", 1);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    // One hour a week, so only one of the two study times is used each week.
    const planned = plan.classes.filter((c) => c.status === "planned");
    const week = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - new Date(Date.parse(`${date}T00:00:00Z`)).getUTCDay() * 86_400_000).toISOString().slice(0, 10);
    const byWeek = new Map<string, number>();
    for (const c of planned) for (const d of c.days) byWeek.set(week(d.date), (byWeek.get(week(d.date)) ?? 0) + d.minutes);
    for (const minutes of byWeek.values()) expect(minutes).toBeLessThanOrEqual(60);
    expect(planned.flatMap((c) => c.days).some((d) => d.date === "2026-01-09")).toBe(false);
    expect(planned.flatMap((c) => c.days).some((d) => d.date === "2026-01-12")).toBe(true);
  });

  it("lays study times out in the learner's time zone, across daylight saving", () => {
    profile([{ weekday: 0, start: "18:00", minutes: 60 }], "America/New_York");
    const g = goal("Piano", { weeklyHours: 1 });
    for (const title of ["Scales", "Chords", "Arpeggios", "Sight reading"]) concept(g.id, title, 0.8);

    const plan = planCalendar(store, { now: new Date("2026-03-06T12:00:00Z") }); // Friday before spring forward
    expect(plan.timezone).toBe("America/New_York");
    const planned = plan.classes.filter((c) => c.status === "planned");
    expect(planned.map((c) => c.days[0])).toEqual([
      { date: "2026-03-08", start: "18:00", minutes: 60 },
      { date: "2026-03-15", start: "18:00", minutes: 60 },
      { date: "2026-03-22", start: "18:00", minutes: 60 },
      { date: "2026-03-29", start: "18:00", minutes: 60 },
    ]);
  });

  it("shows a big topic as to be planned after its prerequisites, and plans no class before it", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Quant", { weeklyHours: 2 });
    const first = concept(g.id, "Probability", 1);
    const big = concept(g.id, "Calculus", 6);
    const after = concept(g.id, "Stochastic calculus", 2);
    store.addPrereq(first, big);
    store.addPrereq(big, after);
    store.setBig(big, true);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    expect(plan.classes.map((c) => [c.title, c.status])).toEqual([
      ["Probability", "planned"],
      ["Calculus", "to_plan"],
    ]);
    const toPlan = plan.classes.find((c) => c.status === "to_plan")!;
    expect(toPlan.days).toEqual([{ date: "2026-01-07", start: null, minutes: 0 }]);
    expect(plan.classes.some((c) => c.conceptId === after)).toBe(false);
  });

  it("plans a broken-down topic as the sub-goal's classes in its place, not as a second goal beside it", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const parent = goal("Calculus", { weeklyHours: 1 });
    const topic = concept(parent.id, "Limits", 1);
    const next = concept(parent.id, "Derivatives", 1);
    store.addPrereq(topic, next);
    const child = store.createSubgoal(topic, null);
    const c1 = concept(child.id, "Limit intuition", 0.8);
    const c2 = concept(child.id, "Limit laws", 0.8);
    store.addPrereq(c1, c2);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const planned = plan.classes.filter((c) => c.status === "planned");
    expect(planned.map((c) => c.title)).toEqual(["Limit intuition", "Limit laws", "Derivatives"]);
    expect(planned[0]!.goalId).toBe(child.id);
    expect(planned[0]!.goalSlug).toBe(child.slug);
    // The parent's concept was expanded, not planned again; its hourly cap is the parent's (1h = one 60-minute time a week).
    expect(planned.map((c) => c.days[0]!.date)).toEqual(["2026-01-05", "2026-01-12", "2026-01-19"]);
  });

  it("excludes maintenance goals and paused or finished goals' classes, but keeps what was studied there", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const maint = goal("Keep sharp", { kind: "maintenance", weeklyHours: 1 });
    concept(maint.id, "Facts", 1);
    const paused = goal("Paused", { weeklyHours: 1 });
    const pc = concept(paused.id, "Old topic", 1);
    store.db.run("UPDATE goals SET status = 'paused' WHERE id = ?", paused.id);
    const sid = store.createSession(paused.id, "h", { minutes: 45, focus: { conceptId: pc, title: "Old topic" } });
    store.db.run("UPDATE sessions SET status = 'done', started_at = '2026-01-02T10:00:00.000Z', ended_at = '2026-01-02T10:45:00.000Z' WHERE id = ?", sid);
    const done = goal("Finished", { weeklyHours: 1 });
    const dc = concept(done.id, "Done topic", 1);
    proficient(dc);
    store.db.run("UPDATE goals SET status = 'done' WHERE id = ?", done.id);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    expect(plan.classes.filter((c) => c.status === "planned")).toEqual([]);
    expect(plan.classes.filter((c) => c.status === "studied")).toMatchObject([{ conceptId: pc, title: "Old topic", days: [{ date: "2026-01-02", start: "10:00", minutes: 45 }] }]);
  });

  it("with no study times has only dates given and says why classes are not dated", () => {
    profile([]);
    const g = goal("Astronomy", { weeklyHours: 2, deadline: "2026-02-01" });
    const stars = concept(g.id, "Stars", 1);
    addAssignment(store, g.id, { title: "Star chart", due: "2026-01-20", conceptId: stars, material: "1. Draw it." });

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    expect(plan.classes.filter((c) => c.status === "planned").every((c) => c.days.length === 0)).toBe(true);
    expect(plan.issues).toContainEqual(expect.objectContaining({ kind: "no_study_times", goals: [{ id: g.id, slug: g.slug, statement: "Astronomy" }] }));
    const month = calendarInRange(plan, "2026-01-01", "2026-02-28");
    expect(month.classes).toEqual([]);
    expect(month.events.map((e) => e.kind).sort()).toEqual(["deadline", "homework"]);
    expect(month.issues.some((i) => i.kind === "no_study_times")).toBe(true);
  });

  it("says when the goals ask for more hours than the study times hold", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const a = goal("A", { weeklyHours: 2 });
    concept(a.id, "A1", 1);
    const b = goal("B", { weeklyHours: 2 });
    concept(b.id, "B1", 1);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    expect(plan.issues.find((i) => i.kind === "overcommitted")).toMatchObject({
      requiredWeeklyMinutes: 240,
      availableWeeklyMinutes: 60,
      ways: [expect.objectContaining({ kind: "more_study_time", minutesPerWeek: 180 })],
    });
  });

  it("previews what a change would move, without storing anything", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("French", { weeklyHours: 2 });
    const a = concept(g.id, "Greetings", 1);
    const b = concept(g.id, "Numbers", 1);
    store.addPrereq(a, b);
    const before = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const bBefore = before.classes.find((c) => c.conceptId === b)!;

    // Fewer hours for Numbers: it takes less time and the classes around it move.
    const preview = previewCalendar(store, { now: new Date("2026-01-05T12:00:00Z") }, { hours: { [b]: 0.5 } });
    const bAfter = preview.plan.classes.find((c) => c.conceptId === b)!;
    expect(bAfter.minutes).toBe(38); // 0.5h * 1.25 = 37.5 -> 38 min, its own estimate
    expect(preview.moved.map((m) => m.conceptId)).toContain(b);
    expect(preview.moved.find((m) => m.conceptId === b)).toMatchObject({ fromMinutes: bBefore.minutes, toMinutes: 38 });
    // The plan as things are is unchanged.
    expect(planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") })).toEqual(before);

    // Moving Numbers to a Saturday puts it there and leaves the other class alone.
    const moved = previewCalendar(store, { now: new Date("2026-01-05T12:00:00Z") }, { chosen: { [b]: { date: "2026-01-10", start: "10:00", minutes: 75 } } });
    expect(moved.plan.classes.find((c) => c.conceptId === b)!.days[0]).toMatchObject({ date: "2026-01-10", start: "10:00" });
    expect(moved.moved.find((m) => m.conceptId === b)!.to[0]!.date).toBe("2026-01-10");
  });

  it("lays out a chosen class that is not the next one first, and continues what doesn't fit on its day", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }, { weekday: 5, start: "18:00", minutes: 60 }]);
    const g = goal("German", { weeklyHours: 3 });
    const a = concept(g.id, "A", 1);
    const b = concept(g.id, "B", 1);
    store.addPrereq(a, b);
    let plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [b]: { date: "2026-01-07", start: "10:00", minutes: 90 } },
    });
    const planned = plan.classes.filter((c) => c.status === "planned");
    const bClass = planned.find((c) => c.conceptId === b)!;
    const aClass = planned.find((c) => c.conceptId === a)!;
    expect(bClass.days[0]).toMatchObject({ date: "2026-01-07", start: "10:00", minutes: 75 });
    expect(bClass.locked).toBe(true); // laid out before A ends in a relaxed goal
    expect(aClass.days[0]!.date).toBe("2026-01-05");

    // A longer chosen class spills into the goal's next study times after its day.
    const g2 = goal("Italian", { weeklyHours: 3 });
    const long = concept(g2.id, "Long", 2); // 150 minutes
    plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [long]: { date: "2026-01-07" } },
    });
    const longClass = plan.classes.find((c) => c.conceptId === long)!;
    expect(longClass.days).toEqual([
      { date: "2026-01-07", start: "18:00", minutes: 60 },
      { date: "2026-01-09", start: "18:00", minutes: 60 },
      { date: "2026-01-12", start: "18:00", minutes: 30 },
    ]);
  });

  it("reports a chosen day that passed without study, and plans the class again by study times", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Physics", { weeklyHours: 1 });
    const a = concept(g.id, "Forces", 1);
    const past = "2026-01-04";
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z"), chosen: { [a]: { date: past, start: "10:00", minutes: 60 } } });
    const cls = plan.classes.find((c) => c.conceptId === a)!;
    expect(cls.days[0]!.date).toBe("2026-01-05"); // planned again, not stuck on the missed day
    expect(cls.chosen).toBeUndefined();
    expect(plan.issues).toContainEqual(expect.objectContaining({ kind: "chosen_missed", conceptId: a, date: past }));

    // Studied on its chosen day: it wasn't missed.
    const sid = store.createSession(g.id, "h", { minutes: 45, focus: { conceptId: a, title: "Forces" } });
    store.db.run("UPDATE sessions SET status = 'done', started_at = ?, ended_at = ? WHERE id = ?", "2026-01-04T18:00:00.000Z", "2026-01-04T18:45:00.000Z", sid);
    const after = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z"), chosen: { [a]: { date: past, start: "10:00", minutes: 60 } } });
    expect(after.issues.some((i) => i.kind === "chosen_missed")).toBe(false);
  });

  it("lays every chosen class on its own day first, so one class's overflow doesn't take another's day", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 2, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("French", { weeklyHours: 4 });
    const a = concept(g.id, "A", 3); // 225 min, spills over many study times
    const b = concept(g.id, "B", 1);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [a]: { date: "2026-01-05" }, [b]: { date: "2026-01-06" } },
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(b)!.days[0]).toMatchObject({ date: "2026-01-06", start: "18:00", minutes: 60 });
    expect(byId.get(b)!.chosen).toEqual({ date: "2026-01-06" });
    expect(byId.get(a)!.days[0]).toMatchObject({ date: "2026-01-05", start: "18:00" });
    expect(byId.get(a)!.days.some((d) => d.date === "2026-01-06")).toBe(false);
  });

  it("lets go of a chosen day today when its study time has already passed", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Music", { weeklyHours: 2 });
    const a = concept(g.id, "Scales", 1);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T19:00:00Z"), // Monday 19:00: today's 18:00 study time has passed
      chosen: { [a]: { date: "2026-01-05" } },
    });
    const cls = plan.classes.find((c) => c.conceptId === a)!;
    expect(cls.days[0]!.date).toBe("2026-01-07"); // planned again at the next study time
    expect(cls.chosen).toBeUndefined();
    expect(plan.issues).toContainEqual(expect.objectContaining({ kind: "chosen_missed", conceptId: a, date: "2026-01-05" }));
  });

  it("sends a chosen class that doesn't fit today into the goal's next study times, without calling it missed", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Two today", { weeklyHours: 2 });
    const a = concept(g.id, "A", 0.8); // 60 min, the whole Monday study time
    const b = concept(g.id, "B", 0.4); // 30 min: no real time remains today
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [a]: { date: "2026-01-05" }, [b]: { date: "2026-01-05" } },
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(a)!.days[0]!.date).toBe("2026-01-05");
    expect(byId.get(b)!.days[0]!.date).toBe("2026-01-07"); // next study time, not missed
    expect(byId.get(b)!.chosen).toEqual({ date: "2026-01-05" });
    expect(plan.issues.some((i) => i.kind === "chosen_missed")).toBe(false);
  });

  it("treats a strict class's chosen day today after its study time passed as missed, not refused", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Strict today", { weeklyHours: 1, mode: "strict" });
    const a = concept(g.id, "A", 1);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T19:00:00Z"),
      chosen: { [a]: { date: "2026-01-05" } },
    });
    const cls = plan.classes.find((c) => c.conceptId === a)!;
    expect(cls.days[0]!.date).toBe("2026-01-07");
    expect(cls.chosen).toBeUndefined();
    expect(plan.issues).toContainEqual(expect.objectContaining({ kind: "chosen_missed", conceptId: a, date: "2026-01-05" }));
    expect(plan.issues.some((i) => i.kind === "chosen_refused")).toBe(false);
  });

  it("shows a chosen class's kept day on its class, and says what a move breaks before it is kept", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Geometry", { weeklyHours: 2 });
    const a = concept(g.id, "Lines", 1);
    const b = concept(g.id, "Angles", 1);
    store.addPrereq(a, b);
    const now = new Date("2026-01-05T12:00:00Z");
    const kept = planCalendar(store, { now, chosen: { [b]: { date: "2026-01-12" } } });
    const bClass = kept.classes.find((c) => c.conceptId === b)!;
    expect(bClass.chosen).toEqual({ date: "2026-01-12" });
    expect(bClass.days[0]!.date).toBe("2026-01-12");

    // Moving Angles before Lines ends is allowed in a relaxed goal, but shown as a break.
    const early = previewCalendar(store, { now }, { chosen: { [b]: { date: "2026-01-05" } } });
    expect(early.breaks).toContainEqual(expect.objectContaining({ kind: "before_prerequisite", conceptId: b }));
  });

  it("shows a move after a date the class is needed for as a late break", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Logic", { weeklyHours: 1, deadline: "2026-01-06" });
    const a = concept(g.id, "Proofs", 1);
    const now = new Date("2026-01-05T12:00:00Z");
    const p = previewCalendar(store, { now }, { chosen: { [a]: { date: "2026-01-12" } } });
    expect(p.breaks).toContainEqual(expect.objectContaining({ kind: "late", conceptId: a, date: "2026-01-06", daysLate: 13 }));
  });

  it("refuses a strict goal's chosen day before what builds on it ends, and reports it", () => {
    profile([{ weekday: 5, start: "18:00", minutes: 60 }]);
    const g = goal("Latin", { weeklyHours: 1, mode: "strict" });
    const a = concept(g.id, "A", 1);
    const b = concept(g.id, "B", 1);
    store.addPrereq(a, b);
    const now = new Date("2026-01-05T12:00:00Z");
    const plan = planCalendar(store, {
      now,
      chosen: { [b]: { date: "2026-01-09", start: "10:00", minutes: 90 } },
    });
    const bClass = plan.classes.find((c) => c.conceptId === b)!;
    expect(bClass.days[0]!.date).not.toBe("2026-01-09");
    expect(plan.issues).toContainEqual(expect.objectContaining({ kind: "chosen_refused", conceptId: b, date: "2026-01-09" }));
    const p = previewCalendar(store, { now }, { chosen: { [b]: { date: "2026-01-09", start: "10:00", minutes: 90 } } });
    expect(p.breaks).toContainEqual(expect.objectContaining({ kind: "refused", conceptId: b }));
  });

  it("plans a strict goal's lesson after its milestone gate, without a prerequisite edge", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Analysis", { weeklyHours: 2, mode: "strict" });
    const later = concept(g.id, "Eigenvalues", 1); // created first
    const earlier = concept(g.id, "Vectors", 1); // milestone 1 comes first
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m1', ?, 'M1', 'Check M1', 0)", g.id);
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m2', ?, 'M2', 'Check M2', 1)", g.id);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m1', ?)", earlier);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m2', ?)", later);
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const planned = plan.classes.filter((c) => c.status === "planned");
    expect(planned.map((c) => c.title)).toEqual(["Vectors", "Eigenvalues"]);
    expect(planned[1]!.days[0]!.date >= planned[0]!.days.at(-1)!.date).toBe(true);
  });

  it("does not let an optional milestone concept hold a strict gate forever", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Astronomy", { weeklyHours: 2, mode: "strict" });
    const a = concept(g.id, "A", 1);
    const o = concept(g.id, "O", 1);
    const b = concept(g.id, "B", 1);
    store.lowerTarget(g.id, "familiar", null, [o]);
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m1', ?, 'M1', 'Check M1', 0)", g.id);
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m2', ?, 'M2', 'Check M2', 1)", g.id);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m1', ?), ('m1', ?)", a, o);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m2', ?)", b);
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    expect(plan.classes.filter((c) => c.status === "planned").map((c) => c.title)).toEqual(["A", "B"]);
    expect(plan.issues.some((i) => i.kind === "beyond_horizon")).toBe(false);
  });

  it("does not schedule a strict goal's later lesson while an earlier milestone waits on an unplanned sub-goal", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Topology", { weeklyHours: 2, mode: "strict" });
    const b = concept(g.id, "Homotopy", 1);
    const a = concept(g.id, "Fundamental group", 1);
    store.createSubgoal(a, null); // its own roadmap isn't approved yet
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m1', ?, 'M1', 'Check M1', 0)", g.id);
    store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m2', ?, 'M2', 'Check M2', 1)", g.id);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m1', ?)", a);
    store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m2', ?)", b);
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    expect(plan.classes.filter((c) => c.status === "planned")).toEqual([]);
    expect(plan.classes).toContainEqual(expect.objectContaining({ conceptId: a, status: "to_plan" }));
  });

  it("keeps the roadmap after a future chosen class from jumping ahead, in a goal and a sub-goal", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }, { weekday: 5, start: "18:00", minutes: 60 }]);
    const g = goal("Spanish", { weeklyHours: 3 });
    concept(g.id, "A", 0.4);
    const b = concept(g.id, "B", 0.4);
    concept(g.id, "C", 0.4);
    let plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z"), chosen: { [b]: { date: "2026-01-09" } } });
    const byTitle = (title: string) => plan.classes.find((c) => c.title === title && c.status === "planned")!;
    expect(byTitle("A").days[0]!.date).toBe("2026-01-05");
    expect(byTitle("B").days[0]).toMatchObject({ date: "2026-01-09", start: "18:00" });
    expect(byTitle("C").days[0]!.date >= "2026-01-12").toBe(true);

    // Inside a broken-down topic: the parent's next lesson waits for the chosen child class too.
    const parent = goal("Calculus", { weeklyHours: 3 });
    const topic = concept(parent.id, "Limits", 1);
    const next = concept(parent.id, "Derivatives", 0.4);
    store.addPrereq(topic, next);
    const child = store.createSubgoal(topic, null);
    concept(child.id, "X", 0.4);
    const y = concept(child.id, "Y", 0.4);
    plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z"), chosen: { [y]: { date: "2026-01-09" } } });
    const yClass = plan.classes.find((c) => c.conceptId === y)!;
    const nextClass = plan.classes.find((c) => c.conceptId === next)!;
    expect(yClass.days[0]).toMatchObject({ date: "2026-01-09", start: "18:00" });
    expect(nextClass.days[0]!.date >= "2026-01-12").toBe(true);
  });
  it("lays a class on its course day, untimed on a day with no study time, for a usual study time's length (CAL6)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("History", { weeklyHours: 1 });
    const a = concept(g.id, "A", 0.8); // 60 min, one usual study time
    const b = concept(g.id, "B", 0.8);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      courseDays: { [a]: "2026-01-06" }, // Tuesday: no study time
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(a)!.days).toEqual([{ date: "2026-01-06", start: null, minutes: 60 }]);
    expect(byId.get(a)!.courseDay).toBe("2026-01-06");
    // What comes after it waits until after its day, and its time counts toward the goal's weekly hours.
    expect(byId.get(b)!.days[0]!.date >= "2026-01-12").toBe(true);
  });


  it("counts an untimed course-day class toward its goal's weekly hours (CAL6)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Economics", { weeklyHours: 1 });
    const a = concept(g.id, "A", 0.8); // 60 min, the whole week's 1 hour
    const b = concept(g.id, "B", 0.8);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      courseDays: { [a]: "2026-01-06" }, // Tuesday: no study time, placed untimed
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(a)!.days[0]).toEqual({ date: "2026-01-06", start: null, minutes: 60 });
    // B doesn't also use Wednesday of the same week over the goal's 1 hour a week.
    expect(byId.get(b)!.days[0]!.date >= "2026-01-12").toBe(true);
  });

  it("lets the learner's chosen day win over the course day, and Plan it for me goes back to the course day (CAL6)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("French", { weeklyHours: 1 });
    const a = concept(g.id, "A", 0.8);
    const now = new Date("2026-01-05T12:00:00Z");
    const moved = planCalendar(store, {
      now,
      courseDays: { [a]: "2026-01-05" },
      chosen: { [a]: { date: "2026-01-06", start: "10:00", minutes: 60 } },
    });
    const movedClass = moved.classes.find((c) => c.conceptId === a)!;
    expect(movedClass.days).toEqual([{ date: "2026-01-06", start: "10:00", minutes: 60 }]);
    expect(movedClass.chosen).toEqual({ date: "2026-01-06", start: "10:00", minutes: 60 });
    expect(movedClass.courseDay).toBe("2026-01-05");

    // Without the learner's choice, the class is back on the course's day, at its study time.
    const back = planCalendar(store, { now, courseDays: { [a]: "2026-01-05" } });
    const backClass = back.classes.find((c) => c.conceptId === a)!;
    expect(backClass.days).toEqual([{ date: "2026-01-05", start: "18:00", minutes: 60 }]);
    expect(backClass.chosen).toBeUndefined();
    expect(backClass.courseDay).toBe("2026-01-05");
  });

  it("keeps a strict goal's class on its course day before what it builds on, flagged locked and not refused (CAL6)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Latin", { weeklyHours: 1, mode: "strict" });
    const a = concept(g.id, "A", 1);
    const b = concept(g.id, "B", 1);
    store.addPrereq(a, b);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      courseDays: { [b]: "2026-01-05" },
    });
    const bClass = plan.classes.find((c) => c.conceptId === b)!;
    expect(bClass.days[0]).toEqual({ date: "2026-01-05", start: "18:00", minutes: 60 });
    expect(bClass.locked).toBe(true);
    expect(plan.issues.some((i) => i.kind === "chosen_refused")).toBe(false);
  });

  it("keeps a class's own lesson estimate even with a long study time (CAL9)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 180 }]);
    const g = goal("Short lessons", { weeklyHours: 3 });
    const small = concept(g.id, "Small", 0.1); // 7.5 -> 8 min
    const medium = concept(g.id, "Medium", 1); // 75 min
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(small)!.minutes).toBe(8);
    expect(byId.get(medium)!.minutes).toBe(75);
    expect(byId.get(small)!.days[0]).toEqual({ date: "2026-01-05", start: "18:00", minutes: 8 });
  });

  it("does not show proficient or mastered concepts as studied classes, but keeps in-progress history (CAL10)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Geometry", { weeklyHours: 1 });
    const prof = concept(g.id, "Angles", 1);
    const mastered = concept(g.id, "Triangles", 1);
    const inProgress = concept(g.id, "Circles", 1);
    proficient(prof);
    // Make Triangles mastered: proficient, practice since then, later recall two days after.
    clock = new Date("2026-01-01T12:00:00Z");
    for (let i = 0; i < 4; i++) store.recordEvidence(mastered, { kind: "problem", score: 1, grader: "deterministic" });
    clock = new Date("2026-01-01T12:05:00Z");
    store.recordEvidence(mastered, { kind: "problem", score: 1, grader: "deterministic", artifactRef: "item:p1" });
    clock = new Date("2026-01-03T12:00:00Z");
    store.recordEvidence(mastered, { kind: "assessment", score: 1, grader: "deterministic", artifactRef: "item:a1" });
    store.recordEvidence(mastered, { kind: "assessment", score: 0.9, grader: "deterministic", artifactRef: "item:a2" });
    clock = new Date("2026-01-05T12:00:00Z");
    // Cirles is in progress with one graded answer.
    store.recordEvidence(inProgress, { kind: "problem", score: 0.5, grader: "deterministic" });
    expect(store.concepts(g.id).find((c) => c.id === prof)!.status).toBe("proficient");
    expect(store.concepts(g.id).find((c) => c.id === mastered)!.status).toBe("mastered");
    expect(store.concepts(g.id).find((c) => c.id === inProgress)!.status).toBe("in_progress");
    const session = (conceptId: string, title: string, startedAt: string, minutes: number) => {
      const sid = store.createSession(g.id, "h", { minutes, focus: { conceptId, title } });
      const end = new Date(new Date(startedAt).getTime() + minutes * 60_000).toISOString();
      store.db.run("UPDATE sessions SET status = 'done', started_at = ?, ended_at = ? WHERE id = ?", startedAt, end, sid);
    };
    session(prof, "Angles", "2026-01-02T10:00:00.000Z", 45);
    session(mastered, "Triangles", "2026-01-03T10:00:00.000Z", 60);
    session(inProgress, "Circles", "2026-01-04T10:00:00.000Z", 30);

    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const studied = plan.classes.filter((c) => c.status === "studied");
    // planCalendar keeps every studied row (Home's Today banner shows a proficient lesson done); the calendar range
    // hides proficient and mastered concepts' studied rows but keeps in-progress history.
    expect(studied.map((c) => c.conceptId)).toEqual(expect.arrayContaining([prof, mastered, inProgress]));
    expect(studied.find((c) => c.conceptId === inProgress)).toMatchObject({ status: "studied", minutes: 30, days: [{ date: "2026-01-04", start: "10:00", minutes: 30 }] });
    const calendar = calendarInRange(plan, "2026-01-01", "2026-01-31");
    const calendarStudied = calendar.classes.filter((c) => c.status === "studied");
    expect(calendarStudied.some((c) => c.conceptId === prof || c.conceptId === mastered)).toBe(false);
    expect(calendarStudied).toMatchObject([{ conceptId: inProgress, status: "studied", minutes: 30, days: [{ date: "2026-01-04", start: "10:00", minutes: 30 }] }]);
    expect(calendarStudied.every((c) => c.hideOnCalendar === undefined)).toBe(true);
    // The studied time still counts toward what is left to study.
    const planned = plan.classes.find((c) => c.conceptId === inProgress && c.status === "planned")!;
    expect(planned.minutes).toBe(45); // 75 min lesson - 30 min already studied
  });

  it("honors a chosen start and length on a day that has study times (CAL11)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("French", { weeklyHours: 2 });
    const a = concept(g.id, "Greetings", 1); // 75 min
    const now = new Date("2026-01-05T12:00:00Z");
    const chosen = { date: "2026-01-05", start: "19:30", minutes: 45 };
    const plan = planCalendar(store, { now, chosen: { [a]: chosen } });
    const cls = plan.classes.find((c) => c.conceptId === a)!;
    expect(cls.days[0]).toEqual({ date: "2026-01-05", start: "19:30", minutes: 45 });
    expect(cls.days[1]).toMatchObject({ date: "2026-01-07", start: "18:00" });
    const preview = previewCalendar(store, { now }, { chosen: { [a]: chosen } });
    const moved = preview.moved.find((m) => m.conceptId === a)!;
    expect(moved.to[0]).toEqual({ date: "2026-01-05", start: "19:30", minutes: 45 });
  });

  it("plans a chosen class at its chosen time even when another class keeps the overlapping study time (CAL11)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Two classes", { weeklyHours: 2 });
    const a = concept(g.id, "A", 1); // 75 min
    const b = concept(g.id, "B", 1); // 75 min, chosen
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [b]: { date: "2026-01-05", start: "18:30", minutes: 45 } },
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(b)!.days[0]).toEqual({ date: "2026-01-05", start: "18:30", minutes: 45 });
    expect(byId.get(a)!.days[0]).toEqual({ date: "2026-01-05", start: "18:00", minutes: 60 });
  });

  it("uses a chosen length when the chosen start matches a regular study time, and still displaces that slot for others (CAL11)", () => {
    profile([{ weekday: 1, start: "19:00", minutes: 60 }]);
    const g = goal("Same time", { weeklyHours: 2 });
    const a = concept(g.id, "A", 1); // 75 min
    const b = concept(g.id, "B", 1); // 75 min
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [a]: { date: "2026-01-05", start: "19:00", minutes: 25 } },
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(a)!.days[0]).toEqual({ date: "2026-01-05", start: "19:00", minutes: 25 });
    expect(byId.get(a)!.days[1]).toMatchObject({ date: "2026-01-12", start: "19:00", minutes: 50 });
    expect(byId.get(b)!.days.some((d) => d.date === "2026-01-05" && d.start === "19:00")).toBe(false);
  });

  it("lets go a course day that has passed, planning from today without calling it missed (CAL6)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Geography", { weeklyHours: 1 });
    const a = concept(g.id, "A", 0.8);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      courseDays: { [a]: "2026-01-02" },
    });
    const cls = plan.classes.find((c) => c.conceptId === a)!;
    expect(cls.days[0]).toEqual({ date: "2026-01-05", start: "18:00", minutes: 60 });
    expect(cls.courseDay).toBeUndefined();
    expect(plan.issues.some((i) => i.kind === "chosen_missed")).toBe(false);
  });
  it("keeps later study times for spill-over only at or after the chosen block ends, so a class never overlaps itself (CAL11)", () => {
    profile([{ weekday: 1, start: "19:00", minutes: 60 }]);
    const g = goal("No self-overlap", { weeklyHours: 2 });
    const a = concept(g.id, "A", 1); // 75 min
    const now = new Date("2026-01-05T12:00:00Z");
    const plan = planCalendar(store, { now, chosen: { [a]: { date: "2026-01-05", start: "18:30", minutes: 60 } } });
    const cls = plan.classes.find((c) => c.conceptId === a)!;
    expect(cls.days).toEqual([
      { date: "2026-01-05", start: "18:30", minutes: 60 },
      { date: "2026-01-12", start: "19:00", minutes: 15 },
    ]);
    // A regular study time starting exactly when the chosen block ends is still used for spill-over.
    const g2 = goal("Exact end", { weeklyHours: 2 });
    const b = concept(g2.id, "B", 1);
    const exact = planCalendar(store, { now, chosen: { [b]: { date: "2026-01-05", start: "18:00", minutes: 60 } } });
    expect(exact.classes.find((c) => c.conceptId === b)!.days).toEqual([
      { date: "2026-01-05", start: "18:00", minutes: 60 },
      { date: "2026-01-05", start: "19:00", minutes: 15 },
    ]);
  });

  it("keeps a strict goal's chosen exact time on the same day when an earlier class in the goal finishes first (CAL11)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const g = goal("Strict pair", { weeklyHours: 2, mode: "strict" });
    const a = concept(g.id, "A", 0.4); // 30 min at 18:00
    const b = concept(g.id, "B", 0.4); // 30 min, chosen at 19:30
    store.addPrereq(a, b);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [b]: { date: "2026-01-05", start: "19:30", minutes: 30 } },
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(a)!.days[0]).toEqual({ date: "2026-01-05", start: "18:00", minutes: 30 });
    expect(byId.get(b)!.days[0]).toEqual({ date: "2026-01-05", start: "19:30", minutes: 30 });
    expect(byId.get(b)!.chosen).toEqual({ date: "2026-01-05", start: "19:30", minutes: 30 });
    expect(plan.issues.some((i) => i.kind === "chosen_refused" || i.kind === "chosen_missed")).toBe(false);
  });

  it("treats a strict chosen start already passed today as missed, not refused, when a later study time remains today (CAL11)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }, { weekday: 3, start: "18:00", minutes: 60 }]);
    const g = goal("Strict passed", { weeklyHours: 2, mode: "strict" });
    const a = concept(g.id, "A", 0.4);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"), // noon: chosen 10:00 passed, 18:00 still ahead
      chosen: { [a]: { date: "2026-01-05", start: "10:00", minutes: 30 } },
    });
    const cls = plan.classes.find((c) => c.conceptId === a)!;
    expect(cls.days[0]).toEqual({ date: "2026-01-05", start: "18:00", minutes: 30 });
    expect(cls.chosen).toBeUndefined();
    expect(plan.issues).toContainEqual(expect.objectContaining({ kind: "chosen_missed", conceptId: a, date: "2026-01-05" }));
    expect(plan.issues.some((i) => i.kind === "chosen_refused")).toBe(false);
  });

  it("keeps a strict chosen start inside a regular slot from being scheduled twice at the same time (CAL11)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 180 }]);
    const g = goal("Strict chosen overlap", { weeklyHours: 10, mode: "strict" });
    const a = concept(g.id, "A", 0.8); // 60 min at 18:00
    const b = concept(g.id, "B", 2); // 150 min, chosen at 19:00
    store.addPrereq(a, b);
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [b]: { date: "2026-01-05", start: "19:00", minutes: 150 } },
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(a)!.days).toEqual([{ date: "2026-01-05", start: "18:00", minutes: 60 }]);
    expect(byId.get(b)!.days).toEqual([{ date: "2026-01-05", start: "19:00", minutes: 150 }]);
    expect(byId.get(b)!.days.filter((d) => d.date === "2026-01-05" && d.start === "19:00")).toHaveLength(1);
    expect(byId.get(b)!.chosen).toEqual({ date: "2026-01-05", start: "19:00", minutes: 150 });
    expect(plan.issues.some((i) => i.kind === "chosen_refused" || i.kind === "chosen_missed")).toBe(false);
  });

  it("packs short classes from different goals into one study slot sequentially (CAL9)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 180 }]);
    const ga = goal("Short A", { weeklyHours: 3 });
    const a = concept(ga.id, "A", 0.1); // 8 min
    clock = new Date("2026-01-05T12:00:01Z"); // A's goal was created first
    const gb = goal("Short B", { weeklyHours: 3 });
    const b = concept(gb.id, "B", 0.1); // 8 min
    const plan = planCalendar(store, { now: new Date("2026-01-05T12:00:00Z") });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(a)!.days).toEqual([{ date: "2026-01-05", start: "18:00", minutes: 8 }]);
    expect(byId.get(b)!.days).toEqual([{ date: "2026-01-05", start: "18:08", minutes: 8 }]);
  });

  it("lets another goal use the time left after a short chosen class (CAL9, CAL11)", () => {
    profile([{ weekday: 1, start: "18:00", minutes: 60 }]);
    const ga = goal("Chosen short", { weeklyHours: 2 });
    const a = concept(ga.id, "A", 0.1); // 8 min
    const gb = goal("After chosen", { weeklyHours: 2 });
    const b = concept(gb.id, "B", 0.1); // 8 min
    const plan = planCalendar(store, {
      now: new Date("2026-01-05T12:00:00Z"),
      chosen: { [a]: { date: "2026-01-05", start: "18:00", minutes: 8 } },
    });
    const byId = new Map(plan.classes.filter((c) => c.status === "planned").map((c) => [c.conceptId, c]));
    expect(byId.get(a)!.days).toEqual([{ date: "2026-01-05", start: "18:00", minutes: 8 }]);
    expect(byId.get(a)!.chosen).toEqual({ date: "2026-01-05", start: "18:00", minutes: 8 });
    expect(byId.get(b)!.days).toEqual([{ date: "2026-01-05", start: "18:08", minutes: 8 }]);
  });
});
