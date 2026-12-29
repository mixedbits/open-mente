import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Calendar } from "./Calendar.tsx";
import type { CalendarPlan, Goal } from "./api.ts";
import {
  addDays,
  addMonths,
  calendarEntries,
  calendarGoals,
  calendarRange,
  entriesByDate,
  entryOpenTarget,
  entryTime,
  goalColors,
  shiftAnchor,
  todayInTimezone,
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

  it("lists a class's days, studied classes, given dates and study times, filtered by goal", () => {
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

    const filtered = calendarEntries(plan, slots, range, new Set(["algebra"]));
    expect(filtered.some((e) => e.goalSlug === "algebra")).toBe(false);
    expect(filtered.some((e) => e.goalSlug === "biology")).toBe(true);
    expect(filtered.some((e) => e.kind === "study")).toBe(true); // study times belong to the learner, not a goal
  });

  it("opens a class at its concept, homework at its assignment, events at their goal and study times at settings", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    const entries = calendarEntries(plan, [{ weekday: weekdayOf(today), start: "17:00", minutes: 30 }], calendarRange("week", today));
    const byTitle = (title: string) => entryOpenTarget(entries.find((e) => e.title === title)!);
    expect(byTitle("Eigenvalues")).toEqual({ slug: "algebra", target: { conceptId: "ca" } });
    expect(byTitle("Problem set 1")).toEqual({ slug: "biology", target: { assignmentId: 1, conceptId: "cb" } });
    expect(byTitle("Midterm")).toEqual({ slug: "algebra" });
    expect(entryOpenTarget(entries.find((e) => e.kind === "study")!)).toEqual({ study: true });
  });

  it("gives each goal a color and its name, stable across filtering", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    const goals = sampleGoals();
    const options = calendarGoals(goals, plan);
    expect(options.map((g) => g.statement)).toEqual(["Algebra", "Biology"]);
    expect(new Set(options.map((g) => g.color)).size).toBe(2);
    expect(goalColors(goals, plan).get("algebra")).toBe(options.find((g) => g.slug === "algebra")!.color);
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
    expect(html).toContain("Goals shown");
    expect(html).toContain("Algebra");
    expect(html).toContain("Biology");
    expect(html).toContain("Planned class");
    expect(html).toContain("Eigenvalues");
    expect(html).toContain("Studied");
    expect(html).toContain("Homework due");
    expect(html).toContain("Exam");
    expect(html).toContain("Midterm");
    expect(html).toContain("Deadline");
    expect(html).toContain("Study time");
    expect(html).toContain("Late after Midterm");
    expect(html).toContain("--goal-color");
    expect(html).toContain('<span class="calendar-today-label">Today</span>');
  });

  it("shows each class's lesson status, with Try again and Download readings (BA2)", () => {
    const today = todayInTimezone("UTC");
    const plan = samplePlan(today, addDays(today, 1));
    plan.classes[0]!.lesson = { state: "failed", message: "No model", itemId: "q1" };
    plan.classes[1]!.lesson = { state: "waiting", message: "Readings not downloaded", readings: { count: 1, sites: ["course.test"] } };
    const html = renderToStaticMarkup(
      <Calendar
        goals={sampleGoals()}
        slots={[{ weekday: weekdayOf(today), start: "17:00", minutes: 30 }]}
        timezone="UTC"
        initialPlan={plan}
        onOpenGoal={() => {}}
        onEditStudyTimes={() => {}}
      />,
    );
    expect(html).toContain("Prepare my week");
    expect(html).toContain("Lesson failed");
    expect(html).toContain("Try again");
    expect(html).toContain("Readings not downloaded");
    expect(html).toContain("Download readings");
  });
});
