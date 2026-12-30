import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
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
import type { CalendarClass, CalendarPlan, Goal, LessonStatus, Slot, WeekPlan } from "./api.ts";
import { CalendarClassDialog } from "./CalendarClassDialog.tsx";
import { CostHint } from "./CostEstimate.tsx";
import { keepReadings } from "./courseDownload.ts";
import { Modal } from "./Modal.tsx";
import { MoveDialog } from "./CalendarMove.tsx";
import { RowMenu } from "./RowMenu.tsx";
import {
  calendarEntries,
  calendarRange,
  dayNumber,
  defaultMoveTime,
  entriesByDate,
  entryOpenTarget,
  entryTime,
  formatClock,
  formatDateLong,
  formatDateShort,
  goalColors,
  isTimedEntry,
  KIND_LABEL,
  layoutDay,
  parseClock,
  PREPARE_WEEK_EXPLANATION,
  prepareWeekCopy,
  shiftAnchor,
  snapMinutes,
  todayInTimezone,
  WEEKDAYS,
  weekHourRange,
  weekdayOf,
  type CalendarEntry,
  type CalendarMode,
  type DayBlockLayout,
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

/** A class's lesson status in words (BA2). */
function lessonText(lesson: LessonStatus): string {
  if (lesson.state === "ready") return "Lesson ready";
  if (lesson.state === "making") return "Being made";
  if (lesson.state === "failed") return "Lesson failed";
  return lesson.message ?? "Waiting";
}

function lessonClass(lesson: LessonStatus): string {
  return `calendar-lesson state-${lesson.state}`;
}

function lessonChipText(lesson: LessonStatus): string {
  if (lesson.state === "ready") return "Lesson ready";
  if (lesson.state === "making") return "Being made";
  if (lesson.state === "failed") return "Lesson failed";
  return lesson.message ?? "Waiting";
}

function entryDescription(entry: CalendarEntry): string {
  const label = KIND_LABEL[entry.kind];
  const time = entryTime(entry);
  const late = lateText(entry);
  const cls = entry.class;
  return [
    label,
    entry.title,
    entry.goalStatement,
    formatDateLong(entry.date),
    time ? `at ${time}` : null,
    cls?.chosen?.date === entry.date ? "chosen day" : cls?.courseDay === entry.date ? "course day" : null,
    entry.locked ? "still locked" : null,
    late ? `late ${late}` : null,
    cls?.lesson ? lessonText(cls.lesson) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function openEntry(
  entry: CalendarEntry,
  onOpenGoal: (slug: string, target?: CalendarTarget) => void,
  onOpenClass: (cls: CalendarClass) => void,
  onEditStudyTimes: () => void,
) {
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
}

function EntryButton({
  entry,
  color,
  onOpenGoal,
  onOpenClass,
  onEditStudyTimes,
  onPointerDrag,
  dragSource,
  onMoveClass,
  onClearChosen,
  onRetryLesson,
  onDownloadReadings,
}: {
  entry: CalendarEntry;
  color: string | undefined;
  onOpenGoal: (slug: string, target?: CalendarTarget) => void;
  onOpenClass: (cls: CalendarClass) => void;
  onEditStudyTimes: () => void;
  /** Pointer drag (CAL11): works in every view, mouse and touch, without relying on HTML5 drag. */
  onPointerDrag: (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => void;
  /** Whether this entry is the one being dragged. */
  dragSource: boolean;
  onMoveClass: (cls: CalendarClass, date: string, autoPreview: boolean) => void;
  onClearChosen: (conceptId: string) => void;
  onRetryLesson: (itemId: string) => void;
  onDownloadReadings: (cls: CalendarClass) => void;
}) {
  const label = KIND_LABEL[entry.kind];
  const time = entryTime(entry);
  const late = lateText(entry);
  const open = () => openEntry(entry, onOpenGoal, onOpenClass, onEditStudyTimes);
  const canMove = entry.kind === "planned" && entry.class?.conceptId;
  const cls = entry.class;
  const description = entryDescription(entry);
  return (
    <div
      className={`calendar-entry-wrap${entry.late.length ? " is-late" : ""}${dragSource ? " is-dragging" : ""}`}
      style={{ "--goal-color": color ?? "var(--muted)" } as CSSProperties}
    >
      <button
        type="button"
        className={`calendar-entry kind-${entry.kind}${entry.late.length ? " is-late" : ""}${entry.locked ? " is-locked" : ""}${canMove ? " can-move" : ""}`}
        aria-label={description}
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (canMove && cls) onPointerDrag(e, cls, entry);
        }}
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
        {cls?.lesson && (
          <span className={lessonClass(cls.lesson)}>
            {cls.lesson.state === "failed" && <LuTriangleAlert aria-hidden="true" />}
            {cls.lesson.state === "waiting" && <LuClock aria-hidden="true" />}
            {lessonText(cls.lesson)}
          </span>
        )}
      </button>
      {cls?.lesson?.state === "failed" && cls.lesson.itemId && (
        <button type="button" className="btn ghost small calendar-lesson-action" onClick={() => onRetryLesson(cls.lesson!.itemId!)}>
          Try again
        </button>
      )}
      {cls?.lesson?.state === "waiting" && cls.lesson.readings && cls.conceptId && (
        <button type="button" className="btn ghost small calendar-lesson-action" onClick={() => onDownloadReadings(cls)}>
          Download readings
        </button>
      )}
      {canMove && cls && (
        <span className="calendar-entry-menu">
          <RowMenu
            label={`More for ${entry.title}`}
            items={[
              {
                label: "Move to…",
                hint: "Give this class a day of your own",
                onSelect: () => onMoveClass(cls, cls.chosen?.date ?? entry.date, false),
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
  dragKey,
  onOpenGoal,
  onOpenClass,
  onEditStudyTimes,
  onPointerDrag,
  onMoveClass,
  onClearChosen,
  onRetryLesson,
  onDownloadReadings,
}: {
  entries: readonly CalendarEntry[];
  colors: Map<string, string>;
  dragKey: string | null;
  onOpenGoal: (slug: string, target?: CalendarTarget) => void;
  onOpenClass: (cls: CalendarClass) => void;
  onEditStudyTimes: () => void;
  onPointerDrag: (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => void;
  onMoveClass: (cls: CalendarClass, date: string, autoPreview: boolean) => void;
  onClearChosen: (conceptId: string) => void;
  onRetryLesson: (itemId: string) => void;
  onDownloadReadings: (cls: CalendarClass) => void;
}) {
  return (
    <>
      {entries.map((e) => (
        <EntryButton
          key={e.key}
          entry={e}
          color={e.goalSlug ? colors.get(e.goalSlug) : undefined}
          dragSource={dragKey === e.key}
          onOpenGoal={onOpenGoal}
          onOpenClass={onOpenClass}
          onEditStudyTimes={onEditStudyTimes}
          onPointerDrag={onPointerDrag}
          onMoveClass={onMoveClass}
          onClearChosen={onClearChosen}
          onRetryLesson={onRetryLesson}
          onDownloadReadings={onDownloadReadings}
        />
      ))}
    </>
  );
}

function gridStyle(startMin: number, endMin: number, rangeStartMin: number, totalMinutes: number): CSSProperties {
  const start = Math.max(rangeStartMin, Math.min(rangeStartMin + totalMinutes, startMin));
  const end = Math.max(start, Math.min(rangeStartMin + totalMinutes, endMin));
  return {
    top: `${((start - rangeStartMin) / totalMinutes) * 100}%`,
    height: `${((end - start) / totalMinutes) * 100}%`,
  };
}

function WeekEntry({
  entry,
  color,
  layout,
  style,
  dragging,
  onOpenGoal,
  onOpenClass,
  onEditStudyTimes,
  onMoveClass,
  onClearChosen,
  onRetryLesson,
  onDownloadReadings,
  onPointerDrag,
}: {
  entry: CalendarEntry;
  color: string | undefined;
  layout: DayBlockLayout;
  style: CSSProperties;
  dragging: boolean;
  onOpenGoal: (slug: string, target?: CalendarTarget) => void;
  onOpenClass: (cls: CalendarClass) => void;
  onEditStudyTimes: () => void;
  onMoveClass: (cls: CalendarClass, date: string, autoPreview: boolean) => void;
  onClearChosen: (conceptId: string) => void;
  onRetryLesson: (itemId: string) => void;
  onDownloadReadings: (cls: CalendarClass) => void;
  onPointerDrag: (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => void;
}) {
  const cls = entry.class;
  const canMove = entry.kind === "planned" && !!cls?.conceptId;
  const open = () => openEntry(entry, onOpenGoal, onOpenClass, onEditStudyTimes);
  const time = entryTime(entry);
  const late = lateText(entry);
  const tiny = layout.height <= 20;
  const short = layout.height <= 40;
  const showChips = layout.height >= 42;
  const showGoal = layout.height >= 90 && !!entry.goalStatement;
  const chosen = cls?.chosen?.date === entry.date;
  const course = !chosen && cls?.courseDay === entry.date;
  const menu = cls
    ? [
        ...(canMove
          ? [
              {
                label: "Move to…",
                hint: "Give this class a day of your own",
                onSelect: () => onMoveClass(cls, cls.chosen?.date ?? entry.date, false),
              },
              ...(cls.chosen
                ? [{ label: "Plan it for me", hint: "Let your study times plan this class again", onSelect: () => onClearChosen(cls.conceptId!) }]
                : []),
            ]
          : []),
        ...(cls.lesson?.state === "failed" && cls.lesson.itemId
          ? [{ label: "Try again", onSelect: () => onRetryLesson(cls.lesson!.itemId!) }]
          : []),
        ...(cls.lesson?.state === "waiting" && cls.lesson.readings && cls.conceptId
          ? [{ label: "Download readings", onSelect: () => onDownloadReadings(cls) }]
          : []),
      ]
    : [];
  return (
    <div
      className={`calendar-week-block-wrap${dragging ? " is-dragging" : ""}`}
      style={style}
      data-date={entry.date}
      data-column={layout.column}
      data-columns={layout.columns}
    >
      <button
        type="button"
        className={`calendar-week-block kind-${entry.kind}${entry.late.length ? " is-late" : ""}${entry.locked ? " is-locked" : ""}${tiny ? " is-tiny" : short ? " is-short" : ""}`}
        style={{ "--goal-color": color ?? "var(--muted)" } as CSSProperties}
        data-concept-id={cls?.conceptId ?? undefined}
        aria-label={entryDescription(entry)}
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (canMove && cls) onPointerDrag(e, cls, entry);
        }}
        onClick={open}
      >
        <span className="calendar-week-block-title">{entry.title}</span>
        {!tiny && time && <span className="calendar-week-block-time">{time}</span>}
        {showGoal && (
          <span className="calendar-week-block-goal">
            <span className="goal-dot" aria-hidden="true" />
            {entry.goalStatement}
          </span>
        )}
        {showChips && (chosen || course || entry.late.length > 0 || entry.locked || cls?.lesson) && (
          <span className="calendar-week-chips">
            {chosen && <span className="calendar-week-chip chosen">Chosen</span>}
            {course && <span className="calendar-week-chip chosen">Course day</span>}
            {entry.late.length > 0 && (
              <span className="calendar-week-chip late" title={late}>
                <LuTriangleAlert aria-hidden="true" />
                Late
              </span>
            )}
            {entry.locked && (
              <span className="calendar-week-chip locked" title="Locked: builds on what is not done yet">
                Locked
              </span>
            )}
            {cls?.lesson && (
              <span className={`calendar-week-chip ${lessonClass(cls.lesson)}`} title={lessonText(cls.lesson)}>
                {cls.lesson.state === "failed" && <LuTriangleAlert aria-hidden="true" />}
                {cls.lesson.state === "waiting" && <LuClock aria-hidden="true" />}
                {lessonChipText(cls.lesson)}
              </span>
            )}
          </span>
        )}
      </button>
      {menu.length > 0 && (
        <span className="calendar-week-menu" onPointerDown={(e) => e.stopPropagation()}>
          <RowMenu label={`More for ${entry.title}`} items={menu} />
        </span>
      )}
    </div>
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
  const [move, setMove] = useState<{ cls: CalendarClass; date: string; autoPreview: boolean; start?: string | undefined; minutes?: number | undefined } | null>(null);
  const [openClassId, setOpenClassId] = useState<string | null>(null);
  const [dragging, setDragging] = useState<{ cls: CalendarClass; entry: CalendarEntry } | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [dragPoint, setDragPoint] = useState<{ x: number; y: number } | null>(null);
  const [weekDrag, setWeekDrag] = useState<{ sourceKey: string; cls: CalendarClass; title: string; date: string; startMin: number; minutes: number } | null>(null);
  const weekGridRef = useRef<HTMLDivElement | null>(null);
  const dragStop = useRef<(() => void) | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [weekOpen, setWeekOpen] = useState(false);
  const [week, setWeek] = useState<WeekPlan | null>(null);
  const [weekEstimate, setWeekEstimate] = useState<import("./api.ts").Estimate | null>(null);
  const [weekBusy, setWeekBusy] = useState(false);
  const [weekError, setWeekError] = useState<string | null>(null);
  const [weekProgress, setWeekProgress] = useState<string | null>(null);
  const [weekDone, setWeekDone] = useState<number | null>(null);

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

  const hasBuilding = !!plan?.classes.some((c) => c.lesson?.state === "making" || c.lesson?.state === "waiting");
  useEffect(() => {
    if (!hasBuilding) return;
    const timer = setInterval(() => {
      api
        .getCalendar(range.from, range.to)
        .then((r) => setPlan(r.calendar))
        .catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [hasBuilding, range.from, range.to]);

  // While the Prepare my week dialog is open and lessons are being made, keep its list and counts current (BA3).
  const weekBuilding =
    weekOpen &&
    !!week &&
    week.classes.some(
      (c) => c.status?.state === "making" || (c.status?.state === "waiting" && (c.status?.message === "Waiting for its turn" || (weekDone !== null && !c.toBuild))),
    );
  useEffect(() => {
    if (!weekBuilding) return;
    let live = true;
    const refresh = () =>
      api
        .getPrepareWeek()
        .then((r) => {
          if (!live) return;
          setWeek(r.preview);
          setWeekEstimate(r.estimate);
        })
        .catch(() => {});
    const timer = setInterval(refresh, 1500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [weekBuilding]);

  useEffect(() => () => dragStop.current?.(), []);

  const colors = useMemo(() => goalColors(goals, plan), [goals, plan]);
  const entries = useMemo(() => calendarEntries(plan, slots, range), [plan, slots, range]);
  const byDate = useMemo(() => entriesByDate(entries), [entries]);
  const today = todayInTimezone(timezone);
  const noStudy = plan?.issues.find((i) => i.kind === "no_study_times");
  const over = plan?.issues.find((i) => i.kind === "overcommitted");
  const beyond = plan?.issues.find((i) => i.kind === "beyond_horizon");

  const shift = (direction: -1 | 1) => setAnchor((a) => shiftAnchor(effectiveMode, a, direction));
  const beginMove = (cls: CalendarClass, date: string, autoPreview: boolean, start?: string, minutes?: number) => {
    setActionError(null);
    setMove({ cls, date, autoPreview, start, minutes });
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
  const retryLesson = async (itemId: string) => {
    setActionError(null);
    try {
      await api.retryQueuedLesson(itemId);
      setAttempt((n) => n + 1);
    } catch (e) {
      setActionError((e as Error).message);
    }
  };
  const downloadReadings = async (cls: CalendarClass) => {
    if (!cls.conceptId) return;
    setActionError(null);
    try {
      await keepReadings(cls.goalSlug, cls.conceptId);
      await api.tickAhead().catch(() => {});
      setAttempt((n) => n + 1);
    } catch (e) {
      setActionError((e as Error).message);
    }
  };
  const openWeek = async () => {
    setWeekOpen(true);
    setWeek(null);
    setWeekEstimate(null);
    setWeekError(null);
    setWeekProgress(null);
    setWeekDone(null);
    try {
      const r = await api.getPrepareWeek();
      setWeek(r.preview);
      setWeekEstimate(r.estimate);
    } catch (e) {
      setWeekError((e as Error).message);
    }
  };
  const prepareWeek = async () => {
    if (!week) return;
    setWeekBusy(true);
    setWeekError(null);
    setWeekProgress(null);
    try {
      for (const c of week.classes.filter((x) => x.toBuild && x.readings.waiting && x.readings.count > 0)) {
        setWeekProgress(`Downloading readings for ${c.title}…`);
        await keepReadings(c.goalSlug, c.conceptId).catch((e: Error) => {
          setWeekError(`${c.title}: ${e.message}`);
        });
      }
      setWeekProgress("Starting the lesson builds…");
      const r = await api.prepareMyWeek();
      setWeekDone(r.queued);
      setWeekProgress(null);
      setAttempt((n) => n + 1);
      void api.getPrepareWeek().then((x) => { setWeek(x.preview); setWeekEstimate(x.estimate); }).catch(() => {});
    } catch (e) {
      setWeekError((e as Error).message);
      setWeekProgress(null);
    } finally {
      setWeekBusy(false);
    }
  };
  /** CAL11: drag a planned entry in month, list or the week's all-day row to a day, or a day and time in Week. */
  const startEntryDrag = (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => {
    if (!e.isPrimary || e.button !== 0 || dragStop.current || !cls.conceptId) return;
    const button = e.currentTarget;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const fallback = defaultMoveTime(cls, slots, entry.date, { start: entry.start, minutes: entry.minutes });
    let target = { date: entry.date, start: fallback.start, minutes: fallback.minutes };
    let moving = false;

    const cellAt = (x: number, y: number): HTMLElement | null => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      return el?.closest<HTMLElement>(".calendar-day[data-date], .calendar-list-day[data-date], .calendar-week-allday-day[data-date], .calendar-week-col[data-date]") ?? null;
    };

    const update = (x: number, y: number) => {
      const cell = cellAt(x, y);
      if (!cell?.dataset.date) {
        setDragOver(null);
        return;
      }
      let date = cell.dataset.date;
      const todayInRange = range.from <= today && today <= range.to;
      if (date < today) date = todayInRange ? today : entry.date;
      let start: string | undefined;
      let minutes = fallback.minutes;
      const timedCol = cell.classList.contains("calendar-week-col");
      if (timedCol && weekGridRef.current) {
        const grid = weekGridRef.current;
        const startHour = Number(grid.dataset.startHour);
        const endHour = Number(grid.dataset.endHour);
        const rect = cell.getBoundingClientRect();
        const total = (endHour - startHour) * 60;
        if (Number.isFinite(startHour) && Number.isFinite(endHour) && rect.height > 0 && total > 0) {
          const len = Math.max(5, Math.min(entry.minutes ?? cls.minutes ?? 60, total));
          const raw = startHour * 60 + ((y - rect.top) / rect.height) * total;
          const clamped = Math.max(startHour * 60, Math.min(endHour * 60 - len, snapMinutes(raw, 15)));
          start = formatClock(clamped);
          minutes = len;
        }
      }
      if (start === undefined) {
        const defaults = defaultMoveTime(cls, slots, date, { start: entry.start, minutes: entry.minutes });
        start = defaults.start;
        minutes = defaults.minutes;
      }
      target = { date, start, minutes };
      setDragOver(date);
      setDragPoint({ x, y });
    };

    function track(p: PointerEvent) {
      if (p.pointerId !== pointerId) return;
      if (!moving) {
        if (Math.hypot(p.clientX - startX, p.clientY - startY) < 5) return;
        moving = true;
        setDragging({ cls, entry });
      }
      update(p.clientX, p.clientY);
    }

    function suppressClick(ev: MouseEvent) {
      ev.preventDefault();
      ev.stopPropagation();
    }

    function cleanup(moved = false) {
      dragStop.current = null;
      setDragging(null);
      setDragOver(null);
      setDragPoint(null);
      button.removeEventListener("pointermove", track);
      button.removeEventListener("pointerup", finish);
      button.removeEventListener("pointercancel", cancelled);
      document.removeEventListener("lostpointercapture", lost);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
      if (moved) {
        const reset = () => {
          button.removeEventListener("click", suppressClick, true);
          button.removeEventListener("pointerdown", reset);
          button.removeEventListener("keydown", reset);
        };
        button.addEventListener("click", suppressClick, { capture: true, once: true });
        button.addEventListener("pointerdown", reset, { once: true });
        button.addEventListener("keydown", reset, { once: true });
      }
    }

    function cancel() {
      cleanup();
    }
    function cancelled(p: PointerEvent) {
      if (p.pointerId === pointerId) cancel();
    }
    function lost(p: PointerEvent) {
      if (p.pointerId === pointerId) cancel();
    }
    function key(ev: KeyboardEvent) {
      if (ev.key === "Escape") cancel();
    }
    function finish(p: PointerEvent) {
      if (p.pointerId !== pointerId) return;
      const moved = moving;
      const dropped = { ...target };
      cleanup(moved);
      if (moved) beginMove(cls, dropped.date, true, dropped.start, dropped.minutes);
    }

    dragStop.current = cancel;
    button.setPointerCapture(pointerId);
    button.addEventListener("pointermove", track);
    button.addEventListener("pointerup", finish);
    button.addEventListener("pointercancel", cancelled);
    document.addEventListener("lostpointercapture", lost);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
  };

  /** CAL11: drag a planned class block in the week time grid to another day and/or start time (15-minute steps). */
  const startWeekDrag = (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => {
    if (!e.isPrimary || e.button !== 0 || dragStop.current || !cls.conceptId) return;
    const grid = weekGridRef.current;
    const body = grid?.querySelector<HTMLElement>(".calendar-week-body");
    const cols = grid ? Array.from(grid.querySelectorAll<HTMLElement>(".calendar-week-col")) : [];
    if (!grid || !body || !cols.length) return;
    const startHour = Number(grid.dataset.startHour);
    const endHour = Number(grid.dataset.endHour);
    const rangeStartMin = startHour * 60;
    const rangeEndMin = endHour * 60;
    const totalMinutes = rangeEndMin - rangeStartMin;
    if (!(totalMinutes > 0)) return;
    const originalStart = parseClock(entry.start ?? formatClock(rangeStartMin));
    const length = Math.max(5, Math.min(entry.minutes ?? cls.minutes ?? 60, totalMinutes));
    const button = e.currentTarget;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const sourceKey = entry.key;
    let target = { date: entry.date, startMin: originalStart };
    let moving = false;

    const dayAt = (x: number): string => {
      let best = cols[0]!;
      let bestDist = Infinity;
      for (const col of cols) {
        const r = col.getBoundingClientRect();
        if (x >= r.left && x <= r.right) return col.dataset.date!;
        const dist = x < r.left ? r.left - x : x - r.right;
        if (dist < bestDist) {
          bestDist = dist;
          best = col;
        }
      }
      return best.dataset.date!;
    };

    const update = (x: number, y: number) => {
      const bodyRect = body.getBoundingClientRect();
      const pxPerMin = bodyRect.height / totalMinutes;
      if (!(pxPerMin > 0)) return;
      const snapped = snapMinutes(originalStart + (y - startY) / pxPerMin, 15);
      const startMin = Math.max(rangeStartMin, Math.min(rangeEndMin - length, snapped));
      // Never drag a class onto a past day: clamp to today when it is in this week, else keep its source day.
      const rawDate = dayAt(x);
      const todayInRange = range.from <= today && today <= range.to;
      const date = rawDate < today ? (todayInRange ? today : entry.date) : rawDate;
      target = { date, startMin };
      setWeekDrag({ sourceKey, cls, title: entry.title, date: target.date, startMin, minutes: length });
    };

    function track(p: PointerEvent) {
      if (p.pointerId !== pointerId) return;
      if (!moving) {
        if (Math.hypot(p.clientX - startX, p.clientY - startY) < 5) return;
        moving = true;
      }
      update(p.clientX, p.clientY);
    }

    function suppressClick(ev: MouseEvent) {
      ev.preventDefault();
      ev.stopPropagation();
    }

    function cleanup(moved = false) {
      dragStop.current = null;
      setWeekDrag(null);
      button.removeEventListener("pointermove", track);
      button.removeEventListener("pointerup", finish);
      document.removeEventListener("lostpointercapture", lost);
      button.removeEventListener("pointercancel", cancelled);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
      if (moved) {
        // A captured pointerup can synthesize a click on the original block: swallow it once.
        const reset = () => {
          button.removeEventListener("click", suppressClick, true);
          button.removeEventListener("pointerdown", reset);
          button.removeEventListener("keydown", reset);
        };
        button.addEventListener("click", suppressClick, { capture: true, once: true });
        button.addEventListener("pointerdown", reset, { once: true });
        button.addEventListener("keydown", reset, { once: true });
      }
    }

    function cancel() {
      cleanup();
    }
    function cancelled(p: PointerEvent) {
      if (p.pointerId === pointerId) cancel();
    }
    function lost(p: PointerEvent) {
      if (p.pointerId === pointerId) cancel();
    }
    function key(ev: KeyboardEvent) {
      if (ev.key === "Escape") cancel();
    }
    function finish(p: PointerEvent) {
      if (p.pointerId !== pointerId) return;
      const moved = moving;
      const dropped = { ...target };
      cleanup(moved);
      if (moved) beginMove(cls, dropped.date, true, formatClock(dropped.startMin), length);
    }

    dragStop.current = cancel;
    button.setPointerCapture(pointerId);
    button.addEventListener("pointermove", track);
    button.addEventListener("pointerup", finish);
    document.addEventListener("lostpointercapture", lost);
    button.addEventListener("pointercancel", cancelled);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
  };

  const entryProps = {
    colors,
    onOpenGoal,
    onOpenClass: (cls: CalendarClass) => cls.conceptId && setOpenClassId(cls.conceptId),
    onEditStudyTimes,
    onPointerDrag: (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => startEntryDrag(e, cls, entry),
    onMoveClass: beginMove,
    onClearChosen: (conceptId: string) => void clearChosen(conceptId),
    onRetryLesson: (itemId: string) => void retryLesson(itemId),
    onDownloadReadings: (cls: CalendarClass) => void downloadReadings(cls),
  };
  const chosenIssues = plan?.issues.filter((i) => (i.kind === "chosen_missed" || i.kind === "chosen_refused") && i.conceptId) ?? [];
  const weekHours = weekHourRange(entries);
  const weekRangeStart = weekHours.startHour * 60;
  const weekTotalMinutes = (weekHours.endHour - weekHours.startHour) * 60;
  const weekCopy = week ? prepareWeekCopy(week, { done: weekDone, busy: weekBusy }) : null;

  return (
    <section className="page calendar-page" aria-busy={loading}>
      <div className="page-head">
        <h1>Calendar</h1>
        <p className="lede">
          Every class, homework, exam and deadline in one place. Planned class dates come from your study times and move when your work or your week does. Drag a planned class to another day — or in Week, to a day and time.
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
        <button type="button" className="btn secondary small calendar-prepare-week" onClick={() => void openWeek()}>
          Prepare my week
        </button>
        <h2 className="calendar-range-title">
          <LuCalendarDays aria-hidden="true" />
          {range.monthLabel}
        </h2>
      </div>
      {weekOpen && (
        <Modal title="Prepare my week" onClose={() => setWeekOpen(false)} busy={weekBusy}>
          <div className="prepare-week">
            <p className="hint">{PREPARE_WEEK_EXPLANATION}</p>
            {!week && !weekError && <p className="muted thinking" role="status">Looking at your next seven days…</p>}
            {weekError && <p className="error-text" role="alert">{weekError}</p>}
            {week && weekCopy && (
              <>
                <p className="muted">
                  {weekCopy.summary}
                  {weekEstimate && week.toBuild > 0 && <> <CostHint estimate={weekEstimate} per="the week" /></>}
                </p>
                <p className="hint prepare-week-note" role="status">{weekCopy.note}</p>
                {week.readings > 0 && week.toBuild > 0 && (
                  <p className="hint">
                    {week.readings} reading{week.readings === 1 ? "" : "s"} will download from {week.sites.length ? week.sites.join(", ") : "their sites"} when you press Prepare.
                  </p>
                )}
                {weekDone !== null && week.toBuild > 0 && (
                  <p className="hint" role="status">
                    {weekDone === 0 ? "Nothing new to prepare." : `Preparing ${weekDone} lesson${weekDone === 1 ? "" : "s"} now.`}
                  </p>
                )}
                {weekProgress && <p className="hint thinking" role="status">{weekProgress}</p>}
                {week.classes.length > 0 && (
                  <ul className="prepare-week-list" role="list">
                    {week.classes.map((c) => (
                      <li key={`${c.goalId}:${c.conceptId}`} className={c.cannot ? "cannot" : c.toBuild ? "to-build" : "ready"}>
                        <strong>{formatDateShort(c.date)}{c.start ? ` ${c.start}` : ""}</strong>{" "}
                        <span>{c.title}</span> <span className="muted">({c.goalStatement})</span>
                        <span className="hint">
                          {c.cannot ? ` — can’t be made: ${c.cannot}` : c.status ? ` — ${lessonText(c.status)}` : c.toBuild ? " — will be built" : ""}
                          {c.toBuild && c.readings.count > 0 ? ` · readings from ${c.readings.sites.length ? c.readings.sites.join(", ") : "its course"}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="actions">
                  {weekCopy.prepareLabel && (
                    <button type="button" className="btn" disabled={weekBusy} onClick={() => void prepareWeek()}>
                      {weekCopy.prepareLabel}
                    </button>
                  )}
                  <button type="button" className="btn secondary" disabled={weekBusy} onClick={() => setWeekOpen(false)}>Close</button>
                </div>
              </>
            )}
            {!week && weekError && (
              <div className="actions">
                <button type="button" className="btn secondary" onClick={() => setWeekOpen(false)}>Close</button>
              </div>
            )}
          </div>
        </Modal>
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
                  >
                    <div className="calendar-day-head">
                      <span className="calendar-day-number">{dayNumber(date)}</span>
                      {isToday && <span className="calendar-today-label">Today</span>}
                    </div>
                    <div className="calendar-day-entries">
                      <DayEntries entries={dayEntries} dragKey={dragging?.entry.key ?? null} {...entryProps} />
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {plan && effectiveMode === "week" && (
        <div
          ref={weekGridRef}
          className={`calendar-week${weekDrag ? " is-dragging" : ""}`}
          role="region"
          aria-label={`Week of ${formatDateShort(range.from)}`}
          data-start-hour={weekHours.startHour}
          data-end-hour={weekHours.endHour}
          style={{ "--week-hours": weekHours.endHour - weekHours.startHour } as CSSProperties}
        >
          <div className="calendar-week-head">
            <div className="calendar-week-gutter calendar-week-gutter-head" aria-hidden="true" />
            {range.days.map((date) => {
              const isToday = date === today;
              return (
                <div
                  key={date}
                  className={`calendar-week-head-day${isToday ? " today" : ""}${weekDrag?.date === date ? " drop-target" : ""}`}
                  data-date={date}
                  title={formatDateLong(date)}
                  aria-current={isToday ? "date" : undefined}
                >
                  <h3 className="calendar-week-head-day-heading" id={`calendar-week-head-${date}`}>
                    <span className="calendar-week-head-dayname">{WEEKDAYS[weekdayOf(date)]}</span>
                    <span className="calendar-week-head-date">
                      {dayNumber(date)}
                      {isToday && <span className="calendar-today-label">Today</span>}
                    </span>
                  </h3>
                </div>
              );
            })}
          </div>
          <div className="calendar-week-allday" role="group" aria-label="All day">
            <div className="calendar-week-gutter calendar-week-allday-label">All day</div>
            {range.days.map((date) => {
              const allDay = (byDate.get(date) ?? []).filter((e) => e.kind !== "study" && !isTimedEntry(e));
              const isToday = date === today;
              return (
                <div
                  key={date}
                  className={`calendar-week-allday-day${isToday ? " today" : ""}${dragOver === date ? " drag-over" : ""}`}
                  data-date={date}
                  role="group"
                  aria-labelledby={`calendar-week-head-${date}`}
                >
                  {allDay.length > 0 && (
                    <div className="calendar-day-entries">
                      <DayEntries entries={allDay} dragKey={dragging?.entry.key ?? null} {...entryProps} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="calendar-week-body">
            <div className="calendar-week-hours" aria-hidden="true">
              {Array.from({ length: weekHours.endHour - weekHours.startHour }, (_, i) => weekHours.startHour + i).map((hour) => (
                <span key={hour} className="calendar-week-hour-label" style={{ top: `${((hour - weekHours.startHour) / (weekHours.endHour - weekHours.startHour)) * 100}%` }}>
                  {formatClock(hour * 60)}
                </span>
              ))}
            </div>
            {range.days.map((date) => {
              const isToday = date === today;
              const dayEntries = byDate.get(date) ?? [];
              const layouts = layoutDay(dayEntries);
              const studies = dayEntries.filter((e) => e.kind === "study" && e.start && e.minutes);
              return (
                <div
                  key={date}
                  className={`calendar-week-col${isToday ? " today" : ""}${weekDrag?.date === date ? " drop-target" : ""}${dragOver === date ? " drag-over" : ""}`}
                  data-date={date}
                  role="group"
                  aria-labelledby={`calendar-week-head-${date}`}
                  aria-current={isToday ? "date" : undefined}
                >
                  {studies.map((e) => {
                    const studyLabel = `${KIND_LABEL.study} · ${entryTime(e)}`;
                    return (
                      <button
                        key={e.key}
                        type="button"
                        className="calendar-week-study"
                        aria-label={studyLabel}
                        title={studyLabel}
                        style={gridStyle(parseClock(e.start!), parseClock(e.start!) + (e.minutes ?? 0), weekRangeStart, weekTotalMinutes)}
                        onClick={() => onEditStudyTimes()}
                      >
                        <span>Study time</span>
                      </button>
                    );
                  })}
                  {layouts.map((layout) => (
                    <WeekEntry
                      key={layout.key}
                      entry={layout.entry}
                      color={layout.entry.goalSlug ? colors.get(layout.entry.goalSlug) : undefined}
                      layout={layout}
                      style={{
                        ...gridStyle(layout.startMin, layout.endMin, weekRangeStart, weekTotalMinutes),
                        left: `${(layout.column / layout.columns) * 100}%`,
                        width: `${100 / layout.columns}%`,
                      }}
                      dragging={weekDrag?.sourceKey === layout.key}
                      onOpenGoal={onOpenGoal}
                      onOpenClass={entryProps.onOpenClass}
                      onEditStudyTimes={onEditStudyTimes}
                      onMoveClass={beginMove}
                      onClearChosen={entryProps.onClearChosen}
                      onRetryLesson={entryProps.onRetryLesson}
                      onDownloadReadings={entryProps.onDownloadReadings}
                      onPointerDrag={startWeekDrag}
                    />
                  ))}
                  {weekDrag?.date === date && (
                    <div
                      className="calendar-week-ghost"
                      aria-hidden="true"
                      style={gridStyle(weekDrag.startMin, weekDrag.startMin + weekDrag.minutes, weekRangeStart, weekTotalMinutes)}
                    >
                      <span className="calendar-week-ghost-title">{weekDrag.title}</span>
                      <span className="calendar-week-ghost-time">
                        {formatClock(weekDrag.startMin)} · {weekDrag.minutes} min
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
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
                <li key={date} data-date={date} className={`calendar-list-day${isToday ? " today" : ""}${dragOver === date ? " drag-over" : ""}`}>
                  <h3 id={headingId} className="calendar-day-title">
                    <span>{formatDateLong(date)}</span>
                    {isToday && <span className="calendar-today-label">Today</span>}
                  </h3>
                  <div className="calendar-day-entries">
                    <DayEntries entries={byDate.get(date) ?? []} dragKey={dragging?.entry.key ?? null} {...entryProps} />
                  </div>
                </li>
              );
            })}
        </ol>
      )}

      {plan && entries.length === 0 && (
        <p className="hint" role="status">Nothing on the calendar in these days.</p>
      )}
      {dragging && dragPoint && (
        <div className="calendar-drag-ghost" aria-hidden="true" style={{ left: dragPoint.x + 12, top: dragPoint.y + 12 }}>
          <strong>{dragging.entry.title}</strong>
          <span>{dragOver ? formatDateShort(dragOver) : "Drag onto a day"}</span>
        </div>
      )}
      {move && (
        <MoveDialog
          key={`${move.cls.conceptId}:${move.date}:${move.autoPreview}:${move.start ?? ""}:${move.minutes ?? ""}`}
          cls={move.cls}
          slots={slots}
          timezone={timezone}
          range={{ from: range.from, to: range.to }}
          initialDate={move.date}
          initialStart={move.start}
          initialMinutes={move.minutes}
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
