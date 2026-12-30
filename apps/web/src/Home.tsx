import { useEffect, useState } from "react";
import { useGoalFolders } from "./app/FolderList.tsx";
import { useAdvisor } from "./Advisor.tsx";
import * as api from "./api.ts";
import type { ConceptView, Goal } from "./api.ts";
import { addDays, todayInTimezone } from "./calendarPage.ts";
import { upNext } from "./conceptRow.ts";
import { CostHint, useGoalEstimate } from "./CostEstimate.tsx";
import { cardLessonFor, nextClassAfter, orderCardsByToday, todaysClasses, todaysEvents } from "./homeToday.ts";
import { InlineText } from "./MathText.tsx";
import { TodayBanner } from "./TodayBanner.tsx";

type Listed = Goal & { parentSlug?: string | null };

/** A research space, or a topic broken down from one (it belongs with its space). */
export function inSpace(goals: Listed[]): (g: Listed) => boolean {
  const bySlug = new Map(goals.map((g) => [g.slug, g]));
  return (g) => {
    for (let at: Listed | undefined = g, n = 0; at && n < 8; at = at.parentSlug ? bySlug.get(at.parentSlug) : undefined, n++) if (at.space) return true;
    return false;
  };
}

/** Resolve membership from the live list, even if a lesson card was fetched before a move. */
export function folderMatch(goals: Listed[], filter: string) {
  const bySlug = new Map(goals.map(g => [g.slug, g]));
  return (slug: string) => {
    if (!filter) return true;
    let root = bySlug.get(slug);
    for (let n = 0; root?.parentSlug && n < 8; n++) root = bySlug.get(root.parentSlug);
    return (root?.folderId ?? "unfiled") === filter;
  };
}

/** The lesson a goal has to start or continue now, if any: its roadmap approved, and its next concept one to study here (not a big topic, nor one studied in another goal). */
export function lessonOf(summary: api.GoalSummary): ConceptView | null {
  if (summary.plan?.status !== "approved") return null;
  // A class moved to today is offered first on its day (CAL3).
  const chosenToday = summary.chosenToday ? summary.concepts.find((c) => c.id === summary.chosenToday!.conceptId) : null;
  if (chosenToday && !chosenToday.optional && !chosenToday.big && !chosenToday.subgoal && !chosenToday.sameAs && chosenToday.status !== "locked") return chosenToday;
  const next = upNext(summary.concepts.filter((c) => !c.optional));
  return next && !next.big && !next.subgoal && !next.sameAs ? next : null;
}

/**
 * Home (HM1, HM3): the next lesson of each active course, one card each, to start from here; only courses with a
 * lesson to start or continue have one. With none, an empty state that leads to the advisor or New goal. Beside it,
 * the advisor (AD1, AD2) in the docked panel, to plan what to learn next; New goal makes one by hand.
 */
export function Home({
  goals,
  timezone,
  hasStudyTimes,
  onOpenGoal,
  onStartLesson,
  onEditStudyTimes,
  onNewGoal,
  onGoalStarted,
}: {
  goals: Listed[];
  timezone: string;
  hasStudyTimes: boolean;
  onOpenGoal: (slug: string) => void;
  onStartLesson: (slug: string, concept: { id: string; title: string }) => void;
  onEditStudyTimes: () => void;
  onNewGoal: () => void;
  onGoalStarted: () => void;
}) {
  const space = inSpace(goals);
  const active = goals.filter((g) => g.status === "active" && !space(g));
  const advisor = useAdvisor({ goals, onOpenGoal, onGoalStarted });
  // Every active course is read first: which have a lesson is known only then, and so is whether there are none.
  const [today, setToday] = useState(() => todayInTimezone(timezone));
  // Turns over at midnight in the learner's time zone, also while the app stays open.
  useEffect(() => {
    const timer = setInterval(() => setToday(todayInTimezone(timezone)), 30_000);
    return () => clearInterval(timer);
  }, [timezone]);
  const [read, setRead] = useState<{
    for: string;
    cards: { goal: Goal; summary: api.GoalSummary; lesson: ConceptView; session: api.SessionState | null }[];
    summaries: Map<string, api.GoalSummary>;
    sessions: Map<string, api.SessionState | null>;
    calendar: api.CalendarPlan | null;
    calendarFailed: boolean;
    sessionsFailed: boolean;
    failed: number;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const slugs = active.map((g) => g.slug).join(" ");
  useEffect(() => {
    let live = true;
    const load = async () => {
      const all = await Promise.all(
        active.map((g) => Promise.all([api.getGoal(g.slug).catch(() => null), api.getSession(g.slug).catch(() => null)])),
      );
      const cal = active.length
        ? await api.getCalendar(today, addDays(today, 90), { studied: "all" }).then(
            (r) => ({ calendar: r.calendar, failed: false }),
            () => ({ calendar: null, failed: true }),
          )
        : { calendar: null, failed: false };
      if (!live) return;
      const activeSlugs = new Set(active.map((g) => g.slug));
      const summaries = new Map<string, api.GoalSummary>();
      const sessions = new Map<string, api.SessionState | null>();
      all.forEach(([summary, session], i) => {
        const goal = active[i]!;
        if (summary) summaries.set(goal.slug, summary);
        sessions.set(goal.slug, session);
      });
      const classes = todaysClasses(cal.calendar, today, activeSlugs, sessions);
      const cards = all.flatMap(([summary, session], i) => {
        const goal = active[i]!;
        if (!summary) return [];
        // A course's card names its current lesson, else its first class today not yet done (CAL5).
        const lesson = cardLessonFor(summary, session, classes, lessonOf(summary));
        return lesson ? [{ goal, summary, lesson, session }] : [];
      });
      setRead({
        for: `${slugs}#${attempt}#${today}`,
        cards,
        summaries,
        sessions,
        calendar: cal.calendar,
        calendarFailed: cal.failed,
        sessionsFailed: active.length > 0 && all.some(([, s]) => !s),
        failed: all.filter(([s]) => !s).length,
      });
    };
    void load();
    return () => {
      live = false;
    };
    // (Read again when the courses change, not on every new list of the same ones.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slugs, attempt, today]);
  const folders = useGoalFolders();
  const [choice, setChoice] = useState("");
  const filter = folders.length && (choice === "unfiled" || folders.some(f => f.id === choice)) ? choice : "";
  const matches = folderMatch(goals, filter);
  const activeSlugs = new Set(active.map((g) => g.slug));
  const todayList = todaysClasses(read?.calendar ?? null, today, activeSlugs, read?.sessions ?? new Map());
  const cards = read ? orderCardsByToday(read.cards.filter(c => matches(c.goal.slug)), todayList) : null;
  // What is shown was read for another set of courses: the new one is being read.
  const reading = read?.for !== `${slugs}#${attempt}#${today}`;
  return (
    <section className={`page home workspace ${advisor.open ? "with-tutor" : ""}`} aria-busy={reading}>
      {advisor.node}
      <div className="page-head home-head">
        <div>
          <h1>Up next</h1>
          <p className="lede">The next lesson in each of your courses.</p>
        </div>
        <button type="button" className="btn secondary" onClick={onNewGoal}>New goal</button>
      </div>
      {read && !reading && read.calendarFailed && active.length > 0 && (
        <p className="error-text" role="alert">
          Today’s classes couldn’t be read just now.{" "}
          <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </p>
      )}
      {read && !reading && read.sessionsFailed && active.length > 0 && (
        <p className="error-text" role="alert">
          Lessons under way couldn’t be read just now.{" "}
          <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </p>
      )}
      {active.length > 0 && read && !reading && !read.calendarFailed && !read.sessionsFailed && (
        <TodayBanner
          classes={todayList}
          events={todaysEvents(read.calendar, today)}
          summaries={read.summaries}
          sessions={read.sessions}
          next={nextClassAfter(read.calendar, today)}
          hasStudyTimes={hasStudyTimes}
          onStartLesson={onStartLesson}
          onOpenGoal={onOpenGoal}
          onEditStudyTimes={onEditStudyTimes}
        />
      )}
      {folders.length > 0 && (
        <div className="home-filter">
          <select aria-label="Filter lessons by folder" value={filter} onChange={e => setChoice(e.target.value)}>
            <option value="">All goals</option>
            {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            <option value="unfiled">Unfiled (no folder)</option>
          </select>
          {filter && <button type="button" className="link" onClick={() => setChoice("")}>Clear filter</button>}
        </div>
      )}
      {/* A course that couldn't be read isn't taken for one with nothing to start. */}
      {!!read?.failed && (
        <p className="error-text" role="alert">
          {read.failed === 1 ? "A course" : `${read.failed} courses`} couldn't be read just now.{" "}
          <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </p>
      )}
      {cards === null ? (
        <p className="hint" role="status">Finding your next lessons…</p>
      ) : filter && !cards.length && (reading || read?.failed) ? null : filter && !cards.length ? (
        <p className="hint" role="status">No lessons ready in this group.</p>
      ) : cards.length === 0 && read!.failed === active.length && active.length > 0 ? null : cards.length === 0 ? (
        <div className="home-empty">
          <h2>Nothing up next</h2>
          <p className="muted">
            {active.length === 0
              ? "You have no active courses. Talk to your advisor about what you'd like to learn, or make a goal yourself."
              : "None of your courses has a lesson ready: a roadmap to build or approve is on its course's page. Or plan something new with your advisor."}
          </p>
          <div className="home-cta">
            <button type="button" className="btn" onClick={advisor.show}>Talk to your advisor</button>
            <button type="button" className="btn secondary" onClick={onNewGoal}>New goal</button>
          </div>
        </div>
      ) : (
        <div className="home-cards">
          {cards.map((c) => (
            <NextLesson key={c.goal.id} goal={c.goal} summary={c.summary} lesson={c.lesson} onOpen={() => onOpenGoal(c.goal.slug)} onStart={() => onStartLesson(c.goal.slug, { id: c.lesson.id, title: c.lesson.title })} />
          ))}
        </div>
      )}
    </section>
  );
}

function NextLesson({ goal, summary, lesson, onOpen, onStart }: { goal: Goal; summary: api.GoalSummary; lesson: ConceptView; onOpen: () => void; onStart: () => void }) {
  const estimate = useGoalEstimate(goal.slug, summary);
  return (
    <article className="home-card">
      <button type="button" className="home-goal" title={goal.statement} onClick={onOpen}>
        {goal.statement}
      </button>
      <h2>{lesson.title}</h2>
      <p className="muted home-criteria"><InlineText text={lesson.masteryCriteria} /></p>
      <div className="home-cta">
        <button type="button" className="btn" onClick={onStart}>{lesson.status === "in_progress" ? "Continue lesson" : "Start lesson"}</button>
        {estimate && <CostHint estimate={estimate.session} per="a lesson" />}
      </div>
    </article>
  );
}
