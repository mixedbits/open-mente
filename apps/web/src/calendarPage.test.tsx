import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Calendar } from "./Calendar.tsx";
import type { CalendarPlan, Goal } from "./api.ts";
import {
  attentionOf,
  addDays,
  addMonths,
  calendarEntries,
  calendarRange,
  defaultMoveTime,
  entriesByDate,
  entryOpenTarget,
  entryTime,
  formatClock,
  goalColors,
  layoutDay,
  parseClock,
  shiftAnchor,
  snapMinutes,
  todayInTimezone,
  weekHourRange,
  weekOpensAt,
  weekdayOf,
} from "./calendarPage.ts";

describe("calendar page helpers (CAL2)", () => {
  it("frames a month in whole weeks, a week from Sunday, and a list from today", () => {
    const month = calendarRange("month", "2026-01-15");
    expect(month.from).toBe("2025-12-28");
    expect(month.to).toBe("2026-02-07");
    expect(month.days).toHaveLength(42);
    expect(month.month).toBe("2026-01");
    expect(month.monthLabel).toBe("Jan 2026");

    const week = calendarRange("week", "2026-01-14");
    expect(week.from).toBe("2026-01-11");
    expect(week.to).toBe("2026-01-17");
    expect(week.days).toHaveLength(7);

    const list = calendarRange("list", "2026-01-15");
    expect(list.days).toHaveLength(30);
    expect(list.from).toBe("2026-01-15");
    expect(list.to).toBe("2026-02-13");
  });

  it("moves by a month, week or 30 days and clamps a month's end", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(shiftAnchor("month", "2026-01-31", 1)).toBe("2026-02-28");
    expect(shiftAnchor("week", "2026-01-14", -1)).toBe("2026-01-07");
    expect(shiftAnchor("list", "2026-01-14", 1)).toBe("2026-02-13");
  });

  it("takes today from the learner's time zone, not the computer's", () => {
    const at = new Date("2026-01-01T20:00:00.000Z"); // 05:00 on January 2 in Tokyo
    expect(todayInTimezone("Asia/Tokyo", at)).toBe("2026-01-02");
    expect(todayInTimezone("UTC", at)).toBe("2026-01-01");
  });

  it("lists a class's days, studied classes, given dates and study times", () => {
    const today = todayInTimezone("UTC");
    const tomorrow = addDays(today, 1);
    const plan = samplePlan(today, tomorrow);
    const slots = [{ weekday: weekdayOf(today), start: "17:00", minutes: 30 }];
    const range = calendarRange("week", today);
    const entries = calendarEntries(plan, slots, range);
    expect(entries.map((e) => (e.kind === "study" ? `study:${e.date}` : `${e.kind}:${e.title}`))).toContain("planned:Eigenvalues");
    expect(entries.map((e) => e.kind)).toEqual(expect.arrayContaining(["planned", "studied", "homework", "exam", "study"]));
    expect(entryTime(entries.find((e) => e.kind === "planned")!)).toBe("18:00 · 60 min");
    expect(entriesByDate(entries).get(today)?.map((e) => e.title)).toContain("Eigenvalues");
    // Every goal's entries are shown, each with its goal name and color (CAL8 has no goal filter).
    expect(entries.some((e) => e.goalSlug === "algebra")).toBe(true);
    expect(entries.some((e) => e.goalSlug === "biology")).toBe(true);
    expect(entries.find((e) => e.kind === "study")?.goalSlug).toBeNull();
  });

  it("opens a class at its concept, homework at its assignment, and events at their goal", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    const entries = calendarEntries(plan, [{ weekday: weekdayOf(today), start: "17:00", minutes: 30 }], calendarRange("week", today));
    const byTitle = (title: string) => entryOpenTarget(entries.find((e) => e.title === title)!);
    expect(byTitle("Eigenvalues")).toEqual({ slug: "algebra", target: { conceptId: "ca" } });
    expect(byTitle("Problem set 1")).toEqual({ slug: "biology", target: { assignmentId: 1, conceptId: "cb" } });
    expect(byTitle("Midterm")).toEqual({ slug: "algebra" });
  });

  it("gives each goal a color, stable for its classes and events", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    const colors = goalColors(sampleGoals(), plan);
    expect(colors.get("algebra")).toBeTruthy();
    expect(colors.get("biology")).toBeTruthy();
    expect(colors.get("algebra")).not.toBe(colors.get("biology"));
    expect(colors.get("space")).toBeUndefined();
  });
});

describe("week time grid and move defaults (CAL11)", () => {
  it("parses, formats and snaps clock times to 15 minutes", () => {
    expect(parseClock("18:30")).toBe(1110);
    expect(formatClock(1110)).toBe("18:30");
    expect(formatClock(24 * 60 + 30)).toBe("23:59");
    expect(snapMinutes(1118)).toBe(1125);
    expect(snapMinutes(1100)).toBe(1095);
  });

  it("lays overlapping classes side by side and leaves separate clusters full width", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    plan.classes = [
      { ...plan.classes[0]!, id: "a", title: "A", days: [{ date: today, start: "09:00", minutes: 90 }] },
      { ...plan.classes[0]!, id: "b", conceptId: "cb", title: "B", days: [{ date: today, start: "09:30", minutes: 30 }] },
      { ...plan.classes[0]!, id: "c", conceptId: "cc", title: "C", days: [{ date: today, start: "10:00", minutes: 60 }] },
      { ...plan.classes[0]!, id: "d", conceptId: "cd", title: "D", days: [{ date: today, start: "11:30", minutes: 30 }] },
    ];
    const entries = calendarEntries(plan, [{ weekday: weekdayOf(today), start: "08:00", minutes: 60 }], calendarRange("week", today));
    const layouts = layoutDay(entries);
    // Study time, all-day homework/exam/deadline are left out of the timed layout.
    expect(layouts.map((l) => l.entry.title)).toEqual(["A", "B", "C", "D"]);
    const byTitle = (title: string) => layouts.find((l) => l.entry.title === title)!;
    expect(byTitle("A")).toMatchObject({ startMin: 540, endMin: 630, top: 540, height: 90, column: 0, columns: 2 });
    expect(byTitle("B")).toMatchObject({ startMin: 570, endMin: 600, column: 1, columns: 2 });
    // C overlaps A but not B: it reuses B's column in the same cluster.
    expect(byTitle("C")).toMatchObject({ startMin: 600, endMin: 660, column: 1, columns: 2 });
    // D starts where the cluster ends, so it is a cluster of its own and takes the full width.
    expect(byTitle("D")).toMatchObject({ startMin: 690, endMin: 720, column: 0, columns: 1 });
  });

  it("gives touching entries full width and puts three overlapping entries in three columns", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    plan.events = [];
    plan.classes = [
      { ...plan.classes[0]!, id: "a", title: "A", days: [{ date: today, start: "09:00", minutes: 60 }] },
      { ...plan.classes[0]!, id: "b", conceptId: "cb", title: "B", days: [{ date: today, start: "09:15", minutes: 60 }] },
      { ...plan.classes[0]!, id: "c", conceptId: "cc", title: "C", days: [{ date: today, start: "09:30", minutes: 30 }] },
      { ...plan.classes[0]!, id: "d", conceptId: "cd", title: "D", days: [{ date: today, start: "10:15", minutes: 30 }] },
    ];
    const layouts = layoutDay(calendarEntries(plan, [], calendarRange("week", today)));
    const byTitle = (title: string) => layouts.find((l) => l.entry.title === title)!;
    expect([byTitle("A").column, byTitle("A").columns]).toEqual([0, 3]);
    expect([byTitle("B").column, byTitle("B").columns]).toEqual([1, 3]);
    expect([byTitle("C").column, byTitle("C").columns]).toEqual([2, 3]);
    // D touches the end of the cluster: full width on its own.
    expect([byTitle("D").column, byTitle("D").columns]).toEqual([0, 1]);
  });

  it("puts what follows a very short class beside it", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    plan.events = [];
    plan.classes = [
      { ...plan.classes[0]!, id: "a", title: "A", days: [{ date: today, start: "20:00", minutes: 5 }] },
      { ...plan.classes[0]!, id: "b", conceptId: "cb", title: "B", days: [{ date: today, start: "20:05", minutes: 55 }] },
    ];
    const layouts = layoutDay(calendarEntries(plan, [], calendarRange("week", today)));
    expect(layouts.map((l) => [l.column, l.columns, l.height])).toEqual([[0, 2, 5], [1, 2, 55]]);
  });

  it("picks visible hours from entries and study times, padded and clamped, defaulting to 8–20", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    const range = calendarRange("week", today);
    expect(weekHourRange(calendarEntries(plan, [], range))).toEqual({ startHour: 17, endHour: 20 });
    // A 17:00 study slot pulls the grid up to 16:00; a late class pushes the end to 22:00.
    plan.classes[0]!.days = [{ date: today, start: "20:30", minutes: 60 }];
    plan.classes[1]!.days = [];
    const withStudy = calendarEntries(plan, [{ weekday: weekdayOf(today), start: "17:00", minutes: 30 }], range);
    expect(weekHourRange(withStudy)).toEqual({ startHour: 16, endHour: 23 });
    const base = withStudy.find((e) => e.kind === "planned")!;
    const early = { ...base, key: "early", date: today, start: "00:15", minutes: 30 };
    const late = { ...base, key: "late", date: today, start: "23:30", minutes: 60 };
    expect(weekHourRange([early, late])).toEqual({ startHour: 0, endHour: 24 });
    expect(weekHourRange([])).toEqual({ startHour: 8, endHour: 20 });
  });

  it("defaults a move to the class's chosen/first time, else the day's first study slot, else 18:00", () => {
    const today = todayInTimezone("UTC");
    const tomorrow = addDays(today, 1);
    const cls = samplePlan(today, tomorrow).classes[0]!;
    const slots = [{ weekday: weekdayOf(tomorrow), start: "09:00", minutes: 30 }, { weekday: weekdayOf(tomorrow), start: "08:00", minutes: 30 }];
    // Another day's study time wins over the class's own (Monday 6 PM → Tuesday with an 8 AM study time).
    expect(defaultMoveTime(cls, slots, tomorrow)).toEqual({ start: "08:00", minutes: 60 });
    expect(defaultMoveTime(cls, slots, tomorrow, { start: "18:00", minutes: 60 })).toEqual({ start: "08:00", minutes: 60 });
    const plain = { ...cls, days: [{ date: today, start: null, minutes: 45 }], minutes: 45 };
    expect(defaultMoveTime(plain, slots, tomorrow)).toEqual({ start: "08:00", minutes: 45 });
    expect(defaultMoveTime(plain, [], tomorrow)).toEqual({ start: "18:00", minutes: 45 });
    const chosen = { ...cls, chosen: { date: today, start: "07:15", minutes: 90 } };
    expect(defaultMoveTime(chosen, slots, tomorrow)).toEqual({ start: "07:15", minutes: 90 });
  });

  it("prefers the target day's start, then the dragged occurrence, over the class's first day", () => {
    const today = todayInTimezone("UTC");
    const day2 = addDays(today, 2);
    const day3 = addDays(today, 3);
    const cls = samplePlan(today, addDays(today, 1)).classes[0]!;
    const multi = {
      ...cls,
      minutes: 60,
      days: [
        { date: today, start: "09:00", minutes: 60 },
        { date: day2, start: "14:00", minutes: 90 },
      ],
    };
    // Moving to a day the class already has uses that day's start and length.
    expect(defaultMoveTime(multi, [], day2, { start: "09:00", minutes: 60 })).toEqual({ start: "14:00", minutes: 90 });
    // A day with no occurrence keeps the dragged occurrence's start and length.
    expect(defaultMoveTime(multi, [], day3, { start: "09:00", minutes: 60 })).toEqual({ start: "09:00", minutes: 60 });
    // No occurrence known: fall back to the target day's start, then days[0].
    expect(defaultMoveTime(multi, [], day2)).toEqual({ start: "14:00", minutes: 90 });
    expect(defaultMoveTime(multi, [], day3)).toEqual({ start: "09:00", minutes: 60 });
  });

  it("keeps what was studied off the week's hours, and opens the week at its first class still ahead", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    plan.events = [];
    plan.classes = [
      { ...plan.classes[1]!, minutes: 8154, days: [{ date: today, start: "00:10", minutes: 8154 }] },
      { ...plan.classes[0]!, id: "class:p", conceptId: "cp", title: "Planned", status: "planned", minutes: 60, days: [{ date: addDays(today, -1), start: "09:00", minutes: 60 }, { date: today, start: "21:00", minutes: 60 }] },
    ];
    const entries = calendarEntries(plan, [], { from: addDays(today, -1), to: today, days: [addDays(today, -1), today] } as never);
    expect(weekHourRange(entries)).toEqual({ startHour: 8, endHour: 23 });
    expect(layoutDay(entries.filter((e) => e.date === today)).map((l) => l.entry.title)).toEqual(["Planned"]);
    expect(weekOpensAt(entries, today)).toBe(21 * 60);
    // Tonight's class comes before an early one tomorrow.
    const tomorrow = { ...entries.find((e) => e.kind === "planned")!, key: "next", date: addDays(today, 1), start: "06:00" };
    expect(weekOpensAt([...entries, tomorrow], today)).toBe(21 * 60);
    expect(weekOpensAt(entries, addDays(today, 1))).toBe(9 * 60); // all behind: the week's first
    expect(weekOpensAt(entries.filter((e) => e.kind === "studied"), today)).toBeNull();
  });
});

function sampleGoals(): Goal[] {
  return [
    { id: "ga", slug: "algebra", statement: "Algebra", status: "active", space: false } as Goal,
    { id: "gb", slug: "biology", statement: "Biology", status: "active", space: false } as Goal,
    { id: "gs", slug: "space", statement: "Research space", status: "active", space: true } as Goal,
  ];
}

function samplePlan(today: string, tomorrow: string): CalendarPlan {
  return {
    generatedAt: "2026-01-05T12:00:00.000Z",
    timezone: "UTC",
    issues: [],
    classes: [
      {
        kind: "class",
        id: "class:a",
        conceptId: "ca",
        title: "Eigenvalues",
        masteryCriteria: "Find eigenpairs",
        goalId: "ga",
        goalSlug: "algebra",
        goalStatement: "Algebra",
        status: "planned",
        minutes: 60,
        days: [{ date: today, start: "18:00", minutes: 60 }],
        late: [{ kind: "exam", id: null, title: "Midterm", date: addDays(today, -1), daysLate: 1 }],
      },
      {
        kind: "class",
        id: "class:b",
        conceptId: "cb",
        title: "Cells",
        masteryCriteria: "Explain cells",
        goalId: "gb",
        goalSlug: "biology",
        goalStatement: "Biology",
        status: "studied",
        minutes: 45,
        days: [{ date: today, start: "10:00", minutes: 45 }],
        late: [],
      },
    ],
    events: [
      { kind: "homework", id: "homework:1", date: tomorrow, title: "Problem set 1", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", assignmentId: 1, conceptId: "cb" },
      { kind: "exam", id: "event:2", date: tomorrow, title: "Midterm", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra", eventId: 2 },
      { kind: "deadline", id: "deadline:ga", date: tomorrow, title: "Algebra", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra" },
    ],
  };
}

describe("the Calendar page (CAL2)", () => {
  it("shows a month starting on today in the learner's zone, with goals, study times, labeled kinds and this week's midterm", () => {
    const timezone = "Asia/Tokyo";
    const today = todayInTimezone(timezone);
    const plan = samplePlan(today, addDays(today, 1));
    const html = renderToStaticMarkup(
      <Calendar
        goals={sampleGoals()}
        slots={[{ weekday: weekdayOf(today), start: "17:00", minutes: 30 }]}
        timezone={timezone}
        initialPlan={plan}
        onOpenGoal={() => {}}
        onEditStudyTimes={() => {}}
      />,
    );
    expect(html).toContain("Calendar");
    expect(html).not.toContain("Goals shown");
    expect(html).not.toContain("calendar-goal-filter");
    expect(html).toContain("Algebra");
    expect(html).toContain("Biology");
    expect(html).toContain("Planned class"); // (for a screen reader: on the page a class is its time and title)
    expect(html).toContain("Eigenvalues");
    expect(html).toContain("Studied");
    expect(html).toContain("Homework due");
    expect(html).toContain("Exam");
    expect(html).toContain("Midterm");
    expect(html).toContain("Deadline");
    expect(html).toContain("Study time and courses");
    expect(html).toContain("Late for Midterm");
    expect(html).toContain("--goal-color");
    expect(html).toContain('<span class="calendar-today-label">Today</span>');
  });

  it("says only when and what, and what needs the learner (CAL15)", () => {
    const today = todayInTimezone("UTC");
    const base = samplePlan(today, addDays(today, 1));
    const planned = { ...base.classes[0]!, late: [] };
    const plan: CalendarPlan = {
      ...base,
      events: [],
      classes: [
        { ...planned, id: "1", conceptId: "c1", title: "Ready one", lesson: { state: "ready" } },
        { ...planned, id: "2", conceptId: "c2", title: "Failed one", lesson: { state: "failed", message: "No model", itemId: "q1" } },
        { ...planned, id: "3", conceptId: "c3", title: "Reading one", lesson: { state: "waiting", message: "Readings not downloaded", readings: { count: 1, sites: ["course.test"] } } },
        { ...planned, id: "4", conceptId: "c4", title: "Big topic", status: "to_plan", minutes: null, days: [{ date: today, start: null, minutes: 0 }] },
      ],
    };
    const entries = calendarEntries(plan, [], calendarRange("week", today));
    expect(entries.map((e) => [e.title, attentionOf(e).map((a) => a.label)])).toEqual([["Failed one", ["Lesson failed"]], ["Reading one", ["Readings needed"]], ["Ready one", []]]);
    const html = renderToStaticMarkup(<Calendar goals={sampleGoals()} slots={[]} timezone="UTC" initialPlan={plan} onOpenGoal={() => {}} onEditStudyTimes={() => {}} />);
    for (const gone of ["Prepare my week", "Lesson ready", "Big topic", "Planned class</", "Every class, homework"]) expect(html).not.toContain(gone);
    expect(html).toContain("Lesson failed: No model");
  });
});
