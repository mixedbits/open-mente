import type { GoalSummary, SessionState } from "./api.ts";
import { classAction, clockText, lengthText, nextWhenText, type TodayClass, type TodayEvent } from "./homeToday.ts";

/**
 * The Today banner at the top of Home (CAL5): today's classes in every active course, in time order, each with Start,
 * Continue or why it can't; studied ones marked done; homework due and exams today too. With nothing today, one line
 * naming the next class (or a link to set study times).
 */
export function TodayBanner({
  classes,
  events,
  summaries,
  sessions,
  next,
  hasStudyTimes,
  onStartLesson,
  onOpenGoal,
  onEditStudyTimes,
}: {
  classes: readonly TodayClass[];
  events: readonly TodayEvent[];
  summaries: ReadonlyMap<string, GoalSummary>;
  sessions: ReadonlyMap<string, SessionState | null>;
  next: { title: string; goalStatement: string; date: string; start: string | null } | null;
  hasStudyTimes: boolean;
  onStartLesson: (slug: string, concept: { id: string; title: string }) => void;
  onOpenGoal: (slug: string) => void;
  onEditStudyTimes: () => void;
}) {
  if (!hasStudyTimes && classes.length === 0 && events.length === 0) {
    return (
      <div className="home-today today-empty" role="status">
        <p>
          No study times are set. <button type="button" className="link" onClick={onEditStudyTimes}>Set study times</button> so your classes get planned.
        </p>
      </div>
    );
  }
  if (classes.length === 0 && events.length === 0) {
    return (
      <p className="home-today today-empty" role="status">
        No classes today.{next ? ` Next: ${next.title}, ${nextWhenText(next.date, next.start)}.` : ""}
      </p>
    );
  }
  const n = classes.length;
  return (
    <section className="home-today" aria-label="Today">
      <h2>{n > 0 ? `Today: ${n} class${n === 1 ? "" : "es"}` : "Today"}</h2>
      {!hasStudyTimes && (
        <p className="hint">
          No study times are set. <button type="button" className="link" onClick={onEditStudyTimes}>Set study times</button> so your classes get planned.
        </p>
      )}
      {classes.length > 0 && (
        <ul className="today-classes" role="list">
          {classes.map((entry, i) => {
            const summary = summaries.get(entry.goalSlug);
            const concept = entry.conceptId ? summary?.concepts.find((c) => c.id === entry.conceptId) : undefined;
            const session = sessions.get(entry.goalSlug)?.session ?? null;
            const earlierPending = classes.slice(0, i).some((c) => c.goalSlug === entry.goalSlug && !c.done);
            const action =
              !entry.done && !summary
                ? ({ kind: "cannot", reason: "This course couldn’t be read just now." } as const)
                : classAction(entry, {
                    mode: summary?.goal.mode ?? null,
                    conceptStatus: concept?.status ?? null,
                    gatedBy: concept?.gatedBy ?? null,
                    currentSessionStatus: session?.status ?? null,
                    currentSessionConceptId: session?.blueprint.focus?.conceptId ?? null,
                    parkedActiveConceptIds: (sessions.get(entry.goalSlug)?.parked ?? []).filter((p) => p.status === "active").map((p) => p.conceptId),
                    earlierPending,
                  });
            return (
              <li key={entry.key} className={`today-class${action.kind === "done" ? " done" : ""}`}>
                <span className="today-time">{entry.start ? clockText(entry.start) : "Time not set"}</span>
                <span className="today-body">
                  <strong>{entry.title}</strong>
                  <span className="muted">
                    {entry.goalStatement}
                    {entry.minutes ? ` · ${lengthText(entry.minutes)}` : ""}
                  </span>
                </span>
                {action.kind === "done" && <span className="badge ok">Done</span>}
                {action.kind === "cannot" && <span className="hint today-cannot">{action.reason}</span>}
                {action.kind === "start" && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => entry.conceptId && onStartLesson(entry.goalSlug, { id: entry.conceptId, title: entry.title })}
                  >
                    {action.label}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {events.length > 0 && (
        <ul className="today-events" role="list">
          {events.map((e) => (
            <li key={e.key}>
              <span className="badge soft">{e.kind === "exam" ? "Exam" : "Homework due"}</span>{" "}
              <button type="button" className="link" onClick={() => onOpenGoal(e.goalSlug)}>
                {e.title}
              </button>{" "}
              <span className="muted">{e.goalStatement}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
