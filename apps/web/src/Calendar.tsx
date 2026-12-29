import { useEffect, useMemo, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import {
  LuBookOpen,
  LuCalendarClock,
  LuCalendarDays,
  LuCalendarMinus,
  LuCheck,
  LuChevronLeft,
  LuChevronRight,
  LuCircleAlert,
  LuClipboardList,
  LuClock,
  LuFlag,
  LuGraduationCap,
  LuLayoutGrid,
  LuList,
  LuRows3,
  LuTriangleAlert,
} from "react-icons/lu";
import * as api from "./api.ts";
import type { CalendarClass, CalendarPlan, Goal, Slot } from "./api.ts";
import { CalendarClassDialog } from "./CalendarClassDialog.tsx";
import { MoveDialog } from "./CalendarMove.tsx";
import { RowMenu } from "./RowMenu.tsx";
import {
  calendarEntries,
  calendarGoals,
  calendarRange,
  dayNumber,
  entriesByDate,
  entryOpenTarget,
  entryTime,
  formatDateLong,
  formatDateShort,
  goalColors,
  KIND_LABEL,
  shiftAnchor,
  todayInTimezone,
  WEEKDAYS,
  weekdayOf,
  type CalendarEntry,
  type CalendarMode,
  type EntryKind,
} from "./calendarPage.ts";

const KIND_ICON: Record<EntryKind, ReactNode> = {
  planned: <LuBookOpen aria-hidden="true" />,
  studied: <LuCheck aria-hidden="true" />,
  to_plan: <LuCalendarClock aria-hidden="true" />,
  homework: <LuClipboardList aria-hidden="true" />,
  exam: <LuGraduationCap aria-hidden="true" />,
  due: <LuCalendarMinus aria-hidden="true" />,
  deadline: <LuFlag aria-hidden="true" />,
  study: <LuClock aria-hidden="true" />,
};

export interface CalendarTarget {
  conceptId?: string | null;
  assignmentId?: number | null;
}

function useNarrow(): boolean {
  const query = "(max-width: 760px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const update = () => setNarrow(mq.matches);
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    return undefined;
  }, []);
  return narrow;
}

function lateText(entry: CalendarEntry): string {
  return entry.late
    .map((m) => `after ${m.title} (${m.date}) by ${m.daysLate} day${m.daysLate === 1 ? "" : "s"}`)
    .join(", ");
}

function EntryButton({
  entry,
  color,
  onOpenGoal,
  onOpenClass,
  onEditStudyTimes,
  onDragStartClass,
  onDragEndClass,
  onMoveClass,
  onClearChosen,
}: {
  entry: CalendarEntry;
  color: string | undefined;
  onOpenGoal: (slug: string, target?: CalendarTarget) => void;
  onOpenClass: (cls: CalendarClass) => void;
  onEditStudyTimes: () => void;
  onDragStartClass: (cls: CalendarClass) => void;
  onDragEndClass: () => void;
  onMoveClass: (cls: CalendarClass, date: string, autoPreview: boolean) => void;
  onClearChosen: (conceptId: string) => void;
}) {
  const label = KIND_LABEL[entry.kind];
  const time = entryTime(entry);
  const late = lateText(entry);
  const open = () => {
    if (entry.kind === "planned" && entry.class?.conceptId) {
      onOpenClass(entry.class);
      return;
    }
    const goes = entryOpenTarget(entry);
    if (!goes) return;
    if ("study" in goes) {
      onEditStudyTimes();
      return;
    }
    onOpenGoal(goes.slug, goes.target);
  };
  const canMove = entry.kind === "planned" && entry.class?.conceptId;
  const cls = entry.class;
  const description = [
    label,
    entry.title,
    entry.goalStatement,
    formatDateLong(entry.date),
    time ? `at ${time}` : null,
    cls?.chosen?.date === entry.date ? "chosen day" : cls?.courseDay === entry.date ? "course day" : null,
    entry.locked ? "still locked" : null,
    late ? `late ${late}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      className={`calendar-entry-wrap${entry.late.length ? " is-late" : ""}`}
      style={{ "--goal-color": color ?? "var(--muted)" } as CSSProperties}
    >
      <button
        type="button"
        className={`calendar-entry kind-${entry.kind}${entry.late.length ? " is-late" : ""}${entry.locked ? " is-locked" : ""}`}
        aria-label={description}
        draggable={!!canMove}
        onDragStart={(e) => {
          if (!canMove || !cls) return;
          e.dataTransfer.setData("text/plain", cls.conceptId ?? "");
          e.dataTransfer.effectAllowed = "move";
          onDragStartClass(cls);
        }}
        onDragEnd={onDragEndClass}
        onClick={open}
      >
        <span className="calendar-entry-head">
          <span className="calendar-kind">
            {KIND_ICON[entry.kind]}
            {label}
          </span>
          {time && <span className="calendar-time">{time}</span>}
        </span>
        <span className="calendar-entry-title">{entry.title}</span>
        {entry.goalStatement && (
          <span className="calendar-entry-goal">
            <span className="goal-dot" aria-hidden="true" />
            {entry.goalStatement}
          </span>
        )}
        {cls?.chosen?.date === entry.date && <span className="calendar-chosen">Chosen day</span>}
        {cls?.chosen?.date !== entry.date && cls?.courseDay === entry.date && <span className="calendar-chosen">Course day</span>}
        {entry.late.length > 0 && (
          <span className="calendar-late">
            <LuTriangleAlert aria-hidden="true" />
            Late {late}
          </span>
        )}
        {entry.locked && (
          <span className="calendar-locked">
            <LuCircleAlert aria-hidden="true" />
            Locked: builds on what is not done yet
          </span>
        )}
      </button>
      {canMove && cls && (
        <span className="calendar-entry-menu">
          <RowMenu
            label={`More for ${entry.title}`}
            items={[
              {
                label: "Move to…",
                hint: "Give this class a day of your own",
                onSelect: () => onMoveClass(cls, cls.chosen?.date ?? cls.days[0]?.date ?? entry.date, false),
              },
              ...(cls.chosen
                ? [{ label: "Plan it for me", hint: "Let your study times plan this class again", onSelect: () => onClearChosen(cls.conceptId!) }]
                : []),
            ]}
          />
        </span>
      )}
    </div>
  );
}

function DayEntries({
  entries,
  colors,
  onOpenGoal,
  onOpenClass,
  onEditStudyTimes,
  onDragStartClass,
  onDragEndClass,
  onMoveClass,
  onClearChosen,
}: {
  entries: readonly CalendarEntry[];
  colors: Map<string, string>;
  onOpenGoal: (slug: string, target?: CalendarTarget) => void;
  onOpenClass: (cls: CalendarClass) => void;
  onEditStudyTimes: () => void;
  onDragStartClass: (cls: CalendarClass) => void;
  onDragEndClass: () => void;
  onMoveClass: (cls: CalendarClass, date: string, autoPreview: boolean) => void;
  onClearChosen: (conceptId: string) => void;
}) {
  return (
    <>
      {entries.map((e) => (
        <EntryButton
          key={e.key}
          entry={e}
          color={e.goalSlug ? colors.get(e.goalSlug) : undefined}
          onOpenGoal={onOpenGoal}
          onOpenClass={onOpenClass}
          onEditStudyTimes={onEditStudyTimes}
          onDragStartClass={onDragStartClass}
          onDragEndClass={onDragEndClass}
          onMoveClass={onMoveClass}
          onClearChosen={onClearChosen}
        />
      ))}
    </>
  );
}

export function Calendar({
  goals,
  slots,
  timezone,
  onOpenGoal,
  onEditStudyTimes,
  initialPlan = null,
}: {
  goals: readonly Goal[];
  slots: readonly Slot[];
  /** The learner's time zone (the one the scheduler and the API's local days use). */
  timezone: string;
  onOpenGoal: (slug: string, target?: CalendarTarget) => void;
  onEditStudyTimes: () => void;
  /** A plan already read (tests, and a page shown with its state): the page still reads its range in effect. */
  initialPlan?: CalendarPlan | null;
}) {
  const [mode, setMode] = useState<CalendarMode>("month");
  const narrow = useNarrow();
  const effectiveMode: CalendarMode = narrow ? "list" : mode;
  const [anchor, setAnchor] = useState<string>(() => todayInTimezone(timezone));
  const [plan, setPlan] = useState<CalendarPlan | null>(initialPlan);
  const [loading, setLoading] = useState(!initialPlan);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [move, setMove] = useState<{ cls: CalendarClass; date: string; autoPreview: boolean } | null>(null);
  const [openClassId, setOpenClassId] = useState<string | null>(null);
  const [dragging, setDragging] = useState<CalendarClass | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const range = useMemo(() => calendarRange(effectiveMode, anchor), [effectiveMode, anchor]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    if (!initialPlan) setPlan(null);
    api
      .getCalendar(range.from, range.to)
      .then((r) => {
        if (!live) return;
        setPlan(r.calendar);
        setLoading(false);
      })
      .catch((e: Error) => {
        if (!live) return;
        setError(e.message);
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [range.from, range.to, attempt]);

  const goalOptions = useMemo(() => calendarGoals(goals, plan), [goals, plan]);
  const colors = useMemo(() => goalColors(goals, plan), [goals, plan]);
  const entries = useMemo(() => calendarEntries(plan, slots, range, hidden), [plan, slots, range, hidden]);
  const byDate = useMemo(() => entriesByDate(entries), [entries]);
  const today = todayInTimezone(timezone);
  const noStudy = plan?.issues.find((i) => i.kind === "no_study_times");
  const over = plan?.issues.find((i) => i.kind === "overcommitted");
  const beyond = plan?.issues.find((i) => i.kind === "beyond_horizon");
  const allHidden = goalOptions.length > 0 && goalOptions.every((g) => hidden.has(g.slug));

  const toggleGoal = (slug: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });

  const shift = (direction: -1 | 1) => setAnchor((a) => shiftAnchor(effectiveMode, a, direction));
  const hasStudyTime = (date: string) => slots.some((s) => s.weekday === weekdayOf(date));
  const beginMove = (cls: CalendarClass, date: string, autoPreview: boolean) => {
    setActionError(null);
    setMove({ cls, date, autoPreview });
  };
  const clearChosen = async (conceptId: string) => {
    setActionError(null);
    try {
      await api.clearChosenDay(conceptId);
      setAttempt((n) => n + 1);
    } catch (e) {
      setActionError((e as Error).message);
    }
  };
  const dropOn = (date: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragging) return;
      e.preventDefault();
      if (dragOver !== date) setDragOver(date);
    },
    onDragLeave: () => setDragOver((prev) => (prev === date ? null : prev)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const cls = dragging;
      setDragging(null);
      setDragOver(null);
      if (cls && cls.conceptId) beginMove(cls, date, hasStudyTime(date));
    },
  });

  const entryProps = {
    colors,
    onOpenGoal,
    onOpenClass: (cls: CalendarClass) => cls.conceptId && setOpenClassId(cls.conceptId),
    onEditStudyTimes,
    onDragStartClass: setDragging,
    onDragEndClass: () => setDragging(null),
    onMoveClass: beginMove,
    onClearChosen: (conceptId: string) => void clearChosen(conceptId),
  };
  const chosenIssues = plan?.issues.filter((i) => (i.kind === "chosen_missed" || i.kind === "chosen_refused") && i.conceptId) ?? [];

  return (
    <section className="page calendar-page" aria-busy={loading}>
      <div className="page-head">
        <h1>Calendar</h1>
        <p className="lede">
          Every class, homework, exam and deadline in one place. Planned class dates come from your study times and move when your work or your week does.
        </p>
      </div>

      <div className="calendar-toolbar">
        <div className="segmented calendar-modes" role="group" aria-label="Calendar view">
          <button type="button" className={mode === "month" ? "active" : ""} aria-pressed={mode === "month"} onClick={() => setMode("month")}>
            <LuLayoutGrid aria-hidden="true" /> Month
          </button>
          <button type="button" className={mode === "week" ? "active" : ""} aria-pressed={mode === "week"} onClick={() => setMode("week")}>
            <LuRows3 aria-hidden="true" /> Week
          </button>
          <button type="button" className={mode === "list" ? "active" : ""} aria-pressed={mode === "list"} onClick={() => setMode("list")}>
            <LuList aria-hidden="true" /> List
          </button>
        </div>
        <div className="calendar-nav" role="group" aria-label="Move the calendar">
          <button type="button" className="btn secondary small calendar-arrow" aria-label={effectiveMode === "month" ? "Previous month" : effectiveMode === "week" ? "Previous week" : "Previous 30 days"} onClick={() => shift(-1)}>
            <LuChevronLeft aria-hidden="true" />
          </button>
          <button type="button" className="btn secondary small" onClick={() => setAnchor(todayInTimezone(timezone))}>Today</button>
          <button type="button" className="btn secondary small calendar-arrow" aria-label={effectiveMode === "month" ? "Next month" : effectiveMode === "week" ? "Next week" : "Next 30 days"} onClick={() => shift(1)}>
            <LuChevronRight aria-hidden="true" />
          </button>
        </div>
        <h2 className="calendar-range-title">
          <LuCalendarDays aria-hidden="true" />
          {range.monthLabel}
        </h2>
      </div>

      {goalOptions.length > 0 && (
        <fieldset className="calendar-goal-filter">
          <legend>Goals shown</legend>
          <div className="calendar-goal-options">
            {goalOptions.map((g) => (
              <label key={g.slug} className="calendar-goal-option">
                <input type="checkbox" checked={!hidden.has(g.slug)} onChange={() => toggleGoal(g.slug)} />
                <span className="goal-dot" style={{ background: g.color }} aria-hidden="true" />
                <span>{g.statement}</span>
              </label>
            ))}
            {hidden.size > 0 && (
              <button type="button" className="link" onClick={() => setHidden(new Set())}>Show all</button>
            )}
          </div>
        </fieldset>
      )}

      {noStudy && (
        <div className="calendar-notice" role="status">
          <LuCircleAlert aria-hidden="true" />
          <p>
            No study times are set, so classes have no planned dates yet.{" "}
            <button type="button" className="link" onClick={onEditStudyTimes}>Set study times</button>
          </p>
        </div>
      )}
      {over && (
        <div className="calendar-notice" role="status">
          <LuCircleAlert aria-hidden="true" />
          <p>
            Your goals ask for {Math.round((over.requiredWeeklyMinutes ?? 0) / 6) / 10} hours a week and your study times hold{" "}
            {Math.round((over.availableWeeklyMinutes ?? 0) / 6) / 10}. Some dates run later than their goals’ weekly hours plan.
          </p>
        </div>
      )}
      {beyond && (
        <div className="calendar-notice" role="status">
          <LuCircleAlert aria-hidden="true" />
          <p>Some classes are still ahead beyond the days this calendar plans: add study time or lower a goal’s hours.</p>
        </div>
      )}
      {chosenIssues.map((i) => (
        <div key={`${i.kind}:${i.conceptId}`} className="calendar-notice" role="status">
          <LuTriangleAlert aria-hidden="true" />
          <p>
            {i.kind === "chosen_missed"
              ? `The chosen day for ${i.title} (${i.date}) passed without being studied; it is planned again by your study times.`
              : `The chosen day for ${i.title} (${i.date}) was refused: it is before what this lesson builds on ends.`}{" "}
            <button type="button" className="link" onClick={() => void clearChosen(i.conceptId!)}>Plan it for me</button>
          </p>
        </div>
      ))}
      {actionError && <p className="alert error" role="alert">{actionError}</p>}
      {error && (
        <p className="alert error" role="alert">
          {error}{" "}
          <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </p>
      )}
      {loading && !plan && !error && <p className="muted thinking" role="status">Loading the calendar…</p>}

      {plan && allHidden && (
        <p className="hint" role="status">
          No goals are shown.{" "}
          <button type="button" className="link" onClick={() => setHidden(new Set())}>Show all goals</button>
        </p>
      )}

      {plan && effectiveMode === "month" && (
        <div className="calendar-month" role="grid" aria-label={range.monthLabel}>
          <div className="calendar-weekdays" role="row">
            {WEEKDAYS.map((d) => (
              <div key={d} role="columnheader" aria-label={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][WEEKDAYS.indexOf(d)]}>
                <span aria-hidden="true">{d}</span>
              </div>
            ))}
          </div>
          {Array.from({ length: 6 }, (_, w) => range.days.slice(w * 7, w * 7 + 7)).map((week, wi) => (
            <div key={wi} className="calendar-week-row" role="row">
              {week.map((date) => {
                const inMonth = range.month !== null && date.slice(0, 7) === range.month;
                const isToday = date === today;
                const dayEntries = byDate.get(date) ?? [];
                return (
                  <div
                    key={date}
                    role="gridcell"
                    data-date={date}
                    aria-label={formatDateLong(date)}
                    aria-current={isToday ? "date" : undefined}
                    className={`calendar-day${inMonth ? "" : " outside"}${isToday ? " today" : ""}${dragOver === date ? " drag-over" : ""}`}
                    {...dropOn(date)}
                  >
                    <div className="calendar-day-head">
                      <span className="calendar-day-number">{dayNumber(date)}</span>
                      {isToday && <span className="calendar-today-label">Today</span>}
                    </div>
                    <div className="calendar-day-entries">
                      <DayEntries entries={dayEntries} {...entryProps} />
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {plan && effectiveMode === "week" && (
        <div className="calendar-week" aria-label={`Week of ${formatDateShort(range.from)}`}>
          {range.days.map((date) => {
            const isToday = date === today;
            const dayEntries = byDate.get(date) ?? [];
            const headingId = `calendar-week-${date}`;
            return (
              <section key={date} data-date={date} className={`calendar-week-day${isToday ? " today" : ""}${dragOver === date ? " drag-over" : ""}`} aria-labelledby={headingId} aria-current={isToday ? "date" : undefined} {...dropOn(date)}>
                <h3 id={headingId} className="calendar-day-title">
                  <span>{formatDateShort(date)}</span>
                  {isToday && <span className="calendar-today-label">Today</span>}
                </h3>
                <div className="calendar-day-entries">
                  <DayEntries entries={dayEntries} {...entryProps} />
                </div>
              </section>
            );
          })}
        </div>
      )}

      {plan && effectiveMode === "list" && (
        <ol className="calendar-list" aria-label="Calendar list">
          {range.days
            .filter((date) => (byDate.get(date) ?? []).length > 0)
            .map((date) => {
              const isToday = date === today;
              const headingId = `calendar-list-${date}`;
              return (
                <li key={date} data-date={date} className={`calendar-list-day${isToday ? " today" : ""}${dragOver === date ? " drag-over" : ""}`} {...dropOn(date)}>
                  <h3 id={headingId} className="calendar-day-title">
                    <span>{formatDateLong(date)}</span>
                    {isToday && <span className="calendar-today-label">Today</span>}
                  </h3>
                  <div className="calendar-day-entries">
                    <DayEntries entries={byDate.get(date) ?? []} {...entryProps} />
                  </div>
                </li>
              );
            })}
        </ol>
      )}

      {plan && !allHidden && entries.length === 0 && (
        <p className="hint" role="status">Nothing on the calendar in these days.</p>
      )}
      {move && (
        <MoveDialog
          key={`${move.cls.conceptId}:${move.date}:${move.autoPreview}`}
          cls={move.cls}
          slots={slots}
          timezone={timezone}
          range={{ from: range.from, to: range.to }}
          initialDate={move.date}
          autoPreview={move.autoPreview}
          onClose={() => setMove(null)}
          onMoved={() => setAttempt((n) => n + 1)}
        />
      )}
      {openClassId && (
        <CalendarClassDialog
          key={openClassId}
          conceptId={openClassId}
          onClose={() => setOpenClassId(null)}
          onChanged={() => setAttempt((n) => n + 1)}
          onOpenGoal={(slug) => {
            setOpenClassId(null);
            onOpenGoal(slug);
          }}
        />
      )}
    </section>
  );
}
