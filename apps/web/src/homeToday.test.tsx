import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CalendarPlan, ConceptView, GoalSummary, SessionState } from "./api.ts";
import { TodayBanner } from "./TodayBanner.tsx";
import { classAction, cardLessonFor, clockText, lengthText, nextClassAfter, nextWhenText, orderCardsByToday, todayGoalOrder, todaysClasses, todaysEvents } from "./homeToday.ts";

const TODAY = "2026-01-05";
const plan = {
  generatedAt: "2026-01-05T12:00:00.000Z",
  timezone: "UTC",
  issues: [],
  classes: [
    { kind: "class", id: "class:a", conceptId: "ca", title: "Eigenvalues", masteryCriteria: "Find eigenpairs", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra", status: "planned", minutes: 60, days: [{ date: TODAY, start: "17:00", minutes: 60 }], late: [] },
    { kind: "class", id: "class:b", conceptId: "cb", title: "Cell division", masteryCriteria: "Explain mitosis", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", status: "planned", minutes: 45, days: [{ date: TODAY, start: "19:00", minutes: 45 }], late: [] },
    { kind: "class", id: "studied:1", sessionId: "s1", conceptId: "cb", title: "Cell division", masteryCriteria: "Explain mitosis", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", status: "studied", minutes: 40, days: [{ date: TODAY, start: "18:00", minutes: 40 }], late: [] },
    { kind: "class", id: "class:later", conceptId: "cc", title: "Limits", masteryCriteria: "Find limits", goalId: "gc", goalSlug: "calc", goalStatement: "Calculus", status: "planned", minutes: 90, days: [{ date: "2026-01-10", start: "10:00", minutes: 90 }], late: [] },
  ],
  events: [
    { kind: "homework", id: "homework:1", date: TODAY, title: "Problem set 1", goalId: "gb", goalSlug: "biology", goalStatement: "Biology" },
    { kind: "exam", id: "event:2", date: TODAY, title: "Midterm", goalId: "ga", goalSlug: "algebra", goalStatement: "Algebra" },
    { kind: "homework", id: "homework:2", date: "2026-01-07", title: "Later homework", goalId: "gb", goalSlug: "biology", goalStatement: "Biology" },
  ],
} as CalendarPlan;

describe("Today on Home helpers (CAL5)", () => {
  it("lists today's classes in time order, marks a studied one done, and leaves out other days and inactive goals", () => {
    const classes = todaysClasses(plan, TODAY, new Set(["algebra", "biology"]));
    expect(classes.map((c) => [c.title, c.start, c.minutes, c.done])).toEqual([
      ["Eigenvalues", "17:00", 60, false],
      ["Cell division", "19:00", 45, true],
    ]);
    expect(todaysClasses(plan, TODAY, new Set(["algebra"]))).toHaveLength(1);
    expect(todayGoalOrder(classes)).toEqual(["algebra", "biology"]);
    expect(todaysEvents(plan, TODAY).map((e) => [e.kind, e.title])).toEqual([["exam", "Midterm"], ["homework", "Problem set 1"]]);
    const cards = [{ goal: { slug: "calc" } }, { goal: { slug: "biology" } }, { goal: { slug: "algebra" } }];
    expect(orderCardsByToday(cards, classes).map((c) => c.goal.slug)).toEqual(["algebra", "biology", "calc"]);

    // A studied session that is only active under way is not done; with no planned row it still shows (to continue).
    const activeSessions = new Map<string, SessionState | null>([
      ["biology", { session: { id: "s1", status: "active", fresh: true, blueprint: { focus: { conceptId: "cb" } } } } as unknown as SessionState],
    ]);
    expect(todaysClasses(plan, TODAY, new Set(["algebra", "biology"]), activeSessions).find((c) => c.title === "Cell division")!.done).toBe(false);
    // A lesson started today and then set aside is still active, not done.
    const parked = new Map<string, SessionState | null>([
      ["biology", { session: null, parked: [{ conceptId: "cb", status: "active" }] } as unknown as SessionState],
    ]);
    expect(todaysClasses(plan, TODAY, new Set(["algebra", "biology"]), parked).find((c) => c.title === "Cell division")!.done).toBe(false);
    const onlyStudied = { ...plan, classes: [plan.classes[2]!] };
    expect(todaysClasses(onlyStudied, TODAY, new Set(["biology"])).map((c) => [c.title, c.done])).toEqual([["Cell division", true]]);
    expect(todaysClasses(onlyStudied, TODAY, new Set(["biology"]), activeSessions).map((c) => [c.title, c.done])).toEqual([["Cell division", false]]);
  });

  it("names the next class after today and formats its day and time", () => {
    const next = nextClassAfter(plan, TODAY)!;
    expect(next).toMatchObject({ title: "Limits", date: "2026-01-10", start: "10:00" });
    expect(nextWhenText(next.date, next.start)).toBe("Saturday at 10:00 AM");
    expect(nextClassAfter(plan, "2026-01-10")).toBeNull();
    expect(lengthText(60)).toBe("1 h");
    expect(lengthText(45)).toBe("45 min");
  });

  it("says Start or Continue, Done, or why a class can't be started", () => {
    const entry = todaysClasses(plan, TODAY, new Set(["algebra", "biology"]))[0]!;
    expect(classAction({ ...entry, done: true }, {})).toEqual({ kind: "done" });
    // Strict goals keep locks; a relaxed goal can study a locked class.
    expect(classAction({ ...entry, locked: true }, { mode: "strict", gatedBy: "Checkpoint 1" })).toEqual({ kind: "cannot", reason: "Pass the “Checkpoint 1” checkpoint first." });
    expect(classAction({ ...entry, locked: true }, { mode: "strict" })).toEqual({ kind: "cannot", reason: "Master what it builds on first." });
    expect(classAction({ ...entry, locked: true }, { mode: "relaxed" })).toEqual({ kind: "start", label: "Start" });
    expect(classAction({ ...entry, locked: true }, { mode: null })).toEqual({ kind: "cannot", reason: "This lesson may still be locked: its course couldn’t be read just now." });
    expect(classAction(entry, { earlierPending: true })).toEqual({ kind: "cannot", reason: "Finish or set aside the earlier class today first." });
    expect(classAction(entry, { conceptStatus: "in_progress" })).toEqual({ kind: "start", label: "Continue" });
    expect(classAction(entry, { currentSessionStatus: "active", currentSessionConceptId: entry.conceptId })).toEqual({ kind: "start", label: "Continue" });
    expect(classAction(entry, { currentSessionStatus: "active", currentSessionConceptId: "other" })).toEqual({ kind: "start", label: "Start" });
    expect(classAction(entry, { currentSessionConceptId: "other", parkedActiveConceptIds: [entry.conceptId!] })).toEqual({ kind: "start", label: "Continue" });
  });

  it("picks a card's lesson from an active or fresh ready session, else today's first class, else the roadmap's next", () => {
    const summaryWith = (mode: "relaxed" | "strict", concepts: { id: string; title: string; status: string }[]) =>
      ({ goal: { slug: "algebra", statement: "Algebra", id: "ga", mode }, concepts: concepts.map((c) => ({ ...c, masteryCriteria: "Do it", prereqs: [] })) }) as unknown as GoalSummary;
    const fallback = { id: "next", title: "Next", masteryCriteria: "x", status: "ready", prereqs: [] } as unknown as ConceptView;
    const state = (status: "active" | "ready", fresh: boolean, conceptId: string) =>
      ({ session: { id: "s1", status, fresh, blueprint: { focus: { conceptId } } } }) as unknown as SessionState;
    const summary = summaryWith("strict", [
      { id: "a", title: "A", status: "ready" },
      { id: "b", title: "B", status: "locked" },
    ]);
    const classes = [
      { key: "b", goalSlug: "algebra", goalStatement: "Algebra", conceptId: "b", title: "B", start: "18:00", minutes: 60, done: false, locked: true },
    ];
    // Fresh ready/active session wins; a stale ready session does not.
    expect(cardLessonFor(summary, state("active", false, "a"), classes, fallback)?.id).toBe("a");
    expect(cardLessonFor(summary, state("ready", true, "a"), classes, fallback)?.id).toBe("a");
    expect(cardLessonFor(summary, state("ready", false, "a"), classes, fallback)?.id).toBe("next");
    // A locked strict class today isn't offered on the card: the roadmap's next lesson is.
    expect(cardLessonFor(summary, null, classes, fallback)?.id).toBe("next");
    // In a relaxed goal today's locked class is offered.
    expect(cardLessonFor(summaryWith("relaxed", [{ id: "b", title: "B", status: "locked" }]), null, classes, fallback)?.id).toBe("b");
  });
});

function summary(slug: string, statement: string, concept: { id: string; title: string; status?: string }): GoalSummary {
  return {
    goal: { slug, statement, id: slug, kind: "course", language: "en", status: "active" },
    concepts: [{ id: concept.id, title: concept.title, masteryCriteria: "Do it", status: concept.status ?? "ready", prereqs: [] }],
    plan: { status: "approved" },
  } as unknown as GoalSummary;
}

describe("the Today banner (CAL5)", () => {
  it("shows today's classes with Start, Continue and Done, plus homework due and exams today", () => {
    const classes = todaysClasses(plan, TODAY, new Set(["algebra", "biology"]));
    const summaries = new Map([
      ["algebra", summary("algebra", "Algebra", { id: "ca", title: "Eigenvalues", status: "in_progress" })],
      ["biology", summary("biology", "Biology", { id: "cb", title: "Cell division" })],
    ]);
    const html = renderToStaticMarkup(
      <TodayBanner
        classes={classes}
        events={todaysEvents(plan, TODAY)}
        summaries={summaries}
        sessions={new Map<string, SessionState | null>()}
        next={nextClassAfter(plan, TODAY)}
        hasStudyTimes
        onStartLesson={() => {}}
        onOpenGoal={() => {}}
        onEditStudyTimes={() => {}}
      />,
    );
    expect(html).toContain("Today: 2 classes");
    expect(html).toContain(clockText("17:00"));
    expect(html).toContain("Eigenvalues");
    expect(html).toContain("Algebra · 1 h");
    expect(html).toContain("Continue");
    expect(html).toContain("Done");
    expect(html).toContain("Homework due");
    expect(html).toContain("Problem set 1");
    expect(html).toContain("Exam");
    expect(html).toContain("Midterm");
  });

  it("says nothing today with the next class, or links to set study times", () => {
    const none = renderToStaticMarkup(
      <TodayBanner
        classes={[]}
        events={[]}
        summaries={new Map()}
        sessions={new Map()}
        next={nextClassAfter(plan, TODAY)}
        hasStudyTimes
        onStartLesson={() => {}}
        onOpenGoal={() => {}}
        onEditStudyTimes={() => {}}
      />,
    );
    expect(none).toContain("No classes today. Next: Limits, Saturday at 10:00 AM.");
    const noTimes = renderToStaticMarkup(
      <TodayBanner
        classes={[]}
        events={[]}
        summaries={new Map()}
        sessions={new Map()}
        next={null}
        hasStudyTimes={false}
        onStartLesson={() => {}}
        onOpenGoal={() => {}}
        onEditStudyTimes={() => {}}
      />,
    );
    expect(noTimes).toContain("No study times are set.");
    expect(noTimes).toContain("Set study times");
  });

  it("says why a class can't start, and keeps a second class of a course waiting", () => {
    const two = [
      { key: "a", goalSlug: "algebra", goalStatement: "Algebra", conceptId: "ca", title: "First", start: "17:00", minutes: 60, done: false, locked: false },
      { key: "b", goalSlug: "algebra", goalStatement: "Algebra", conceptId: "cb", title: "Second", start: "18:00", minutes: 60, done: false, locked: false },
    ];
    const summaries = new Map([["algebra", summary("algebra", "Algebra", { id: "ca", title: "First" })]]);
    const html = renderToStaticMarkup(
      <TodayBanner
        classes={two}
        events={[]}
        summaries={summaries}
        sessions={new Map()}
        next={null}
        hasStudyTimes
        onStartLesson={() => {}}
        onOpenGoal={() => {}}
        onEditStudyTimes={() => {}}
      />,
    );
    expect(html).toContain("Finish or set aside the earlier class today first.");
  });

  it("doesn't offer Start for a class whose course couldn't be read", () => {
    const classes = [todaysClasses(plan, TODAY, new Set(["algebra"]))[0]!];
    const html = renderToStaticMarkup(
      <TodayBanner
        classes={classes}
        events={[]}
        summaries={new Map()}
        sessions={new Map()}
        next={null}
        hasStudyTimes
        onStartLesson={() => {}}
        onOpenGoal={() => {}}
        onEditStudyTimes={() => {}}
      />,
    );
    expect(html).toContain("This course couldn’t be read just now.");
    expect(html).not.toContain(">Start<");
  });
});
