import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  LuCalendarDays,
  LuCalendarMinus,
  LuCheck,
  LuChevronLeft,
  LuChevronRight,
  LuCircleAlert,
  LuClipboardList,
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
import { keepReadings } from "./courseDownload.ts";
import { MoveDialog } from "./CalendarMove.tsx";
import { RowMenu } from "./RowMenu.tsx";
import { clockShort } from "./homeToday.ts";
import {
  attentionOf,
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
  shiftAnchor,
  snapMinutes,
  todayInTimezone,
  WEEKDAYS,
  weekHourRange,
  weekOpensAt,
  weekdayOf,
  type CalendarEntry,
  type CalendarMode,
  type DayBlockLayout,
  type EntryKind,
} from "./calendarPage.ts";

/** What tells an entry apart from a class still ahead, which needs no icon. */
const KIND_ICON: Partial<Record<EntryKind, ReactNode>> = {
  studied: <LuCheck aria-hidden="true" />,
  homework: <LuClipboardList aria-hidden="true" />,
  exam: <LuGraduationCap aria-hidden="true" />,
  due: <LuCalendarMinus aria-hidden="true" />,
  deadline: <LuFlag aria-hidden="true" />,
};

/** The view chosen last (CAL15), kept on this computer. */
const MODE_PREF = "openmente.calendar.view";
function savedMode(): CalendarMode {
  try {
    const mode = localStorage.getItem(MODE_PREF);
    if (mode === "month" || mode === "list") return mode;
  } catch {
    // No storage: the week, as at first.
  }
  return "week";
}

/** Most entries a day of the month shows; the rest are a click away in its week. */
const MONTH_DAY_MAX = 4;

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

function entryDescription(entry: CalendarEntry): string {
  const time = entryTime(entry);
  return [KIND_LABEL[entry.kind], entry.title, entry.goalStatement, formatDateLong(entry.date), time ? `at ${time}` : null, ...attentionOf(entry).map((a) => a.detail)]
    .filter(Boolean)
    .join(" · ");
}

/** What can be done with a class where it is: move it, let it be planned again, or put right what stops its lesson. */
function classMenu(entry: CalendarEntry, act: ClassActions) {
  const cls = entry.class;
  if (!cls?.conceptId || entry.kind !== "planned") return [];
  const { lesson, chosen, conceptId } = cls;
  return [
    { label: "Move to…", hint: "Give this class a day of your own", onSelect: () => act.onMoveClass(cls, chosen?.date ?? entry.date, false) },
    ...(chosen ? [{ label: "Plan it for me", hint: "Let your study times plan this class again", onSelect: () => act.onClearChosen(conceptId) }] : []),
    ...(lesson?.state === "failed" && lesson.itemId ? [{ label: "Try the lesson again", onSelect: () => act.onRetryLesson(lesson.itemId!) }] : []),
    ...(lesson?.state === "waiting" && lesson.readings ? [{ label: "Download readings", onSelect: () => act.onDownloadReadings(cls) }] : []),
  ];
}

interface ClassActions {
  onMoveClass: (cls: CalendarClass, date: string, autoPreview: boolean) => void;
  onClearChosen: (conceptId: string) => void;
  onRetryLesson: (itemId: string) => void;
  onDownloadReadings: (cls: CalendarClass) => void;
}

function openEntry(
  entry: CalendarEntry,
  onOpenGoal: (slug: string, target?: CalendarTarget) => void,
  onOpenClass: (cls: CalendarClass) => void,
) {
  if (entry.kind === "planned" && entry.class?.conceptId) {
    onOpenClass(entry.class);
    return;
  }
  const goes = entryOpenTarget(entry);
  if (goes) onOpenGoal(goes.slug, goes.target);
}

interface EntryProps extends ClassActions {
  onOpenGoal: (slug: string, target?: CalendarTarget) => void;
  onOpenClass: (cls: CalendarClass) => void;
  /** Pointer drag (CAL11): works in every view, mouse and touch, without relying on HTML5 drag. */
  onPointerDrag: (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => void;
}

/** One entry in a month, a list or the week's all-day row: when, what, and what needs the learner, if anything does. */
function EntryButton({
  entry,
  color,
  dragSource,
  full,
  ...props
}: EntryProps & {
  entry: CalendarEntry;
  color: string | undefined;
  /** Whether this entry is the one being dragged. */
  dragSource: boolean;
  /** The list has room for the course's name and for what is wrong in words; elsewhere both are in the tooltip. */
  full: boolean;
}) {
  const cls = entry.class;
  const canMove = entry.kind === "planned" && !!cls?.conceptId;
  const attention = attentionOf(entry);
  const menu = classMenu(entry, props);
  return (
    <div className={`calendar-entry-wrap${dragSource ? " is-dragging" : ""}`} style={{ "--goal-color": color ?? "var(--muted)" } as CSSProperties}>
      <button
        type="button"
        className={`calendar-entry kind-${entry.kind}${full ? " is-full" : ""}${canMove ? " can-move" : ""}`}
        aria-label={entryDescription(entry)}
        title={full ? undefined : [entry.title, entry.goalStatement, ...attention.map((a) => a.detail)].filter(Boolean).join("\n")}
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (canMove && cls) props.onPointerDrag(e, cls, entry);
        }}
        onClick={() => openEntry(entry, props.onOpenGoal, props.onOpenClass)}
      >
        {entry.start && <span className="calendar-time">{clockShort(entry.start)}</span>}
        {KIND_ICON[entry.kind]}
        <span className="calendar-entry-title">{entry.title}</span>
        {full && entry.goalStatement && entry.goalStatement !== entry.title && <span className="calendar-entry-goal">{entry.goalStatement}</span>}
        {attention.length > 0 && (
          <span className="calendar-attention">
            <LuTriangleAlert aria-hidden="true" />
            {full && attention.map((a) => a.label).join(" · ")}
          </span>
        )}
      </button>
      {menu.length > 0 && (
        <span className="calendar-entry-menu">
          <RowMenu label={`More for ${entry.title}`} items={menu} />
        </span>
      )}
    </div>
  );
}

function DayEntries({ entries, colors, dragKey, full = false, ...props }: EntryProps & { entries: readonly CalendarEntry[]; colors: Map<string, string>; dragKey: string | null; full?: boolean }) {
  return (
    <>
      {entries.map((e) => (
        <EntryButton key={e.key} entry={e} color={e.goalSlug ? colors.get(e.goalSlug) : undefined} dragSource={dragKey === e.key} full={full} {...props} />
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
  ...props
}: EntryProps & {
  entry: CalendarEntry;
  color: string | undefined;
  layout: DayBlockLayout;
  style: CSSProperties;
  dragging: boolean;
}) {
  const cls = entry.class;
  const canMove = entry.kind === "planned" && !!cls?.conceptId;
  const tiny = layout.height <= 20;
  const short = layout.height <= 40;
  const attention = attentionOf(entry);
  const menu = classMenu(entry, props);
  const time = !short && !!entry.start;
  const goal = layout.height >= 75 && !!entry.goalStatement;
  const warning = layout.height >= 75 && attention.length > 0;
  // As many whole lines of the title as fit above the rest (an hour is 56px tall).
  const lines = Math.min(3, Math.max(1, Math.floor((layout.height * (56 / 60) - 12 - 14 * [time, goal, warning].filter(Boolean).length) / 14.4)));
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
        className={`calendar-week-block kind-${entry.kind}${tiny ? " is-tiny" : ""}`}
        style={{ "--goal-color": color ?? "var(--muted)" } as CSSProperties}
        data-concept-id={cls?.conceptId ?? undefined}
        aria-label={entryDescription(entry)}
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (canMove && cls) props.onPointerDrag(e, cls, entry);
        }}
        title={[entry.title, entry.goalStatement, ...attention.map((a) => a.detail)].filter(Boolean).join("\n")}
        onClick={() => openEntry(entry, props.onOpenGoal, props.onOpenClass)}
      >
        <span className="calendar-week-block-title" style={{ WebkitLineClamp: lines }}>
          {attention.length > 0 && <LuTriangleAlert className="calendar-attention" aria-hidden="true" />}
          {entry.title}
        </span>
        {time && <span className="calendar-week-block-time">{clockShort(entry.start!)}</span>}
        {goal && <span className="calendar-week-block-goal">{entry.goalStatement}</span>}
        {warning && <span className="calendar-week-block-warning">{attention.map((a) => a.label).join(" · ")}</span>}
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
  const [mode, setMode] = useState<CalendarMode>(savedMode);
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
    // (New study times plan the classes again.)
  }, [range.from, range.to, attempt, slots]);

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

  useEffect(() => () => dragStop.current?.(), []);

  const colors = useMemo(() => goalColors(goals, plan), [goals, plan]);
  const entries = useMemo(() => calendarEntries(plan, slots, range), [plan, slots, range]);
  const byDate = useMemo(() => entriesByDate(entries), [entries]);
  const today = todayInTimezone(timezone);
  const noStudy = plan?.issues.find((i) => i.kind === "no_study_times");
  const over = plan?.issues.find((i) => i.kind === "overcommitted");
  const beyond = plan?.issues.find((i) => i.kind === "beyond_horizon");

  const show = (next: CalendarMode, date?: string) => {
    setMode(next);
    if (date) setAnchor(date);
    try {
      localStorage.setItem(MODE_PREF, next);
    } catch {
      // Not remembered.
    }
  };
  const shift = (direction: -1 | 1) => setAnchor((a) => shiftAnchor(effectiveMode, a, direction));
  const beginMove = (cls: CalendarClass, date: string, autoPreview: boolean, start?: string, minutes?: number) => {
    setActionError(null);
    setMove({ cls, date, autoPreview, start, minutes });
  };
  const clearChosen = async (...conceptIds: string[]) => {
    setActionError(null);
    try {
      for (const id of conceptIds) await api.clearChosenDay(id);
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
  /** CAL11: drag a planned entry in month, list or the week's all-day row to a day, or a day and time in Week. */
  const startEntryDrag = (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => {
    if (!e.isPrimary || e.button !== 0 || dragStop.current || !cls.conceptId) return;
    const button = e.currentTarget;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let target: { date: string; start: string; minutes: number } | null = null;
    let moving = false;

    const cellAt = (x: number, y: number): HTMLElement | null => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      return el?.closest<HTMLElement>(".calendar-day[data-date], .calendar-list-day[data-date], .calendar-week-allday-day[data-date], .calendar-week-col[data-date]") ?? null;
    };

    const update = (x: number, y: number) => {
      setDragPoint({ x, y });
      const cell = cellAt(x, y);
      if (!cell?.dataset.date) {
        // Released outside a day cell: no move is offered (a stale target would move it to where it never went).
        target = null;
        setDragOver(null);
        return;
      }
      let date = cell.dataset.date;
      const todayInRange = range.from <= today && today <= range.to;
      if (date < today) date = todayInRange ? today : entry.date;
      const defaults = defaultMoveTime(cls, slots, date, { start: entry.start, minutes: entry.minutes });
      let start = defaults.start;
      let minutes = defaults.minutes;
      const timedCol = cell.classList.contains("calendar-week-col");
      if (timedCol && weekGridRef.current) {
        const grid = weekGridRef.current;
        const startHour = Number(grid.dataset.startHour);
        const endHour = Number(grid.dataset.endHour);
        const rect = cell.getBoundingClientRect();
        const total = (endHour - startHour) * 60;
        if (Number.isFinite(startHour) && Number.isFinite(endHour) && rect.height > 0 && total > 0) {
          const len = Math.max(5, Math.min(defaults.minutes, total));
          const raw = startHour * 60 + ((y - rect.top) / rect.height) * total;
          const clamped = Math.max(startHour * 60, Math.min(endHour * 60 - len, snapMinutes(raw, 15)));
          start = formatClock(clamped);
          minutes = len;
        }
      }
      target = { date, start, minutes };
      setDragOver(date);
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
      window.removeEventListener("pointermove", track, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", cancelled, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      if (moved) {
        // Releasing over the original button can synthesize a click: swallow it once.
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
    function key(ev: KeyboardEvent) {
      if (ev.key === "Escape") cancel();
    }
    function finish(p: PointerEvent) {
      if (p.pointerId !== pointerId) return;
      const moved = moving;
      const dropped = target ? { ...target } : null;
      cleanup(moved);
      if (moved && dropped) beginMove(cls, dropped.date, true, dropped.start, dropped.minutes);
    }

    // Track on the window, not with setPointerCapture: WKWebView (the Mac app) can drop pointerup or
    // fire lostpointercapture mid-drag on a captured button, which made dragging silently do nothing.
    dragStop.current = cancel;
    window.addEventListener("pointermove", track, true);
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", cancelled, true);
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
    // From the hours' own top, so scrolling them while dragging counts too.
    const startOffset = startY - body.getBoundingClientRect().top;
    // Hours scrolled under the days' names can't be seen, so they can't be dropped on.
    const topEdge = () => body.previousElementSibling!.getBoundingClientRect().bottom;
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
      const snapped = snapMinutes(originalStart + (Math.max(y, topEdge()) - bodyRect.top - startOffset) / pxPerMin, 15);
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
      window.removeEventListener("pointermove", track, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", cancelled, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      if (moved) {
        // Releasing over the original block can synthesize a click: swallow it once.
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
    function key(ev: KeyboardEvent) {
      if (ev.key === "Escape") cancel();
    }
    function finish(p: PointerEvent) {
      if (p.pointerId !== pointerId) return;
      const moved = moving;
      if (moved) update(p.clientX, p.clientY); // the hours may have scrolled since the pointer last moved
      const dropped = { ...target };
      cleanup(moved);
      if (moved) beginMove(cls, dropped.date, true, formatClock(dropped.startMin), length);
    }

    // Window-level tracking, without setPointerCapture (see startEntryDrag): works in WKWebView too.
    dragStop.current = cancel;
    window.addEventListener("pointermove", track, true);
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", cancelled, true);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
  };

  const entryProps = {
    onOpenGoal,
    onOpenClass: (cls: CalendarClass) => cls.conceptId && setOpenClassId(cls.conceptId),
    onPointerDrag: (e: ReactPointerEvent<HTMLButtonElement>, cls: CalendarClass, entry: CalendarEntry) => startEntryDrag(e, cls, entry),
    onMoveClass: beginMove,
    onClearChosen: (conceptId: string) => void clearChosen(conceptId),
    onRetryLesson: (itemId: string) => void retryLesson(itemId),
    onDownloadReadings: (cls: CalendarClass) => void downloadReadings(cls),
  };
  const missed = plan?.issues.filter((i) => i.kind === "chosen_missed" && i.conceptId) ?? [];
  const refused = plan?.issues.filter((i) => i.kind === "chosen_refused" && i.conceptId) ?? [];
  const weekHours = weekHourRange(entries);
  const weekRangeStart = weekHours.startHour * 60;
  const weekTotalMinutes = (weekHours.endHour - weekHours.startHour) * 60;

  // The week opens where its classes are, and stays at the time it was scrolled to when it is read again.
  const weekScroll = useRef<{ from: string; minute: number } | null>(null);
  const hasPlan = plan !== null;
  useLayoutEffect(() => {
    const grid = weekGridRef.current;
    const body = grid?.querySelector<HTMLElement>(".calendar-week-body");
    if (!grid || !body) return;
    const opensAt = weekOpensAt(entries, today);
    // At first half an hour above the class, clear of the days' names.
    const minute = weekScroll.current?.from === range.from ? weekScroll.current.minute : opensAt === null ? null : opensAt - 30;
    if (minute !== null) grid.scrollTop = ((minute - weekRangeStart) / weekTotalMinutes) * body.offsetHeight;
  }, [hasPlan, effectiveMode, range.from, weekRangeStart, weekTotalMinutes]);

  return (
    <section className="page calendar-page" aria-busy={loading}>
      <div className="page-head">
        <h1>Calendar</h1>
      </div>

      <div className="calendar-toolbar">
        <div className="segmented calendar-modes" role="group" aria-label="Calendar view">
          <button type="button" className={mode === "month" ? "active" : ""} aria-pressed={mode === "month"} onClick={() => show("month")}>
            <LuLayoutGrid aria-hidden="true" /> Month
          </button>
          <button type="button" className={mode === "week" ? "active" : ""} aria-pressed={mode === "week"} onClick={() => show("week")}>
            <LuRows3 aria-hidden="true" /> Week
          </button>
          <button type="button" className={mode === "list" ? "active" : ""} aria-pressed={mode === "list"} onClick={() => show("list")}>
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
        <button type="button" className="btn secondary small calendar-study-plan" onClick={onEditStudyTimes}>Study time and courses</button>
      </div>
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
            Your courses ask for {Math.round((over.requiredWeeklyMinutes ?? 0) / 6) / 10} hours a week and your study times hold{" "}
            {Math.round((over.availableWeeklyMinutes ?? 0) / 6) / 10}, so some wait.{" "}
            <button type="button" className="link" onClick={onEditStudyTimes}>Fit them to your study time</button>
          </p>
        </div>
      )}
      {beyond && !over && (
        <div className="calendar-notice" role="status">
          <LuCircleAlert aria-hidden="true" />
          <p>
            Some classes are too far ahead to have a date.{" "}
            <button type="button" className="link" onClick={onEditStudyTimes}>Change your study time or courses</button>
          </p>
        </div>
      )}
      {missed.length > 0 && (
        <div className="calendar-notice" role="status">
          <LuCircleAlert aria-hidden="true" />
          <p>
            {missed.map((i) => i.title).join(", ")} {missed.length === 1 ? "wasn’t studied on the day you chose, so it is" : "weren’t studied on the days you chose, so they are"} planned again.{" "}
            <button type="button" className="link" onClick={() => void clearChosen(...missed.map((i) => i.conceptId!))}>OK</button>
          </p>
        </div>
      )}
      {refused.map((i) => (
        <div key={i.conceptId} className="calendar-notice" role="status">
          <LuTriangleAlert aria-hidden="true" />
          <p>
            {i.title} can’t be on {formatDateShort(i.date!)}: it is before what it builds on ends.{" "}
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
                const dayEntries = (byDate.get(date) ?? []).filter((e) => e.kind !== "study");
                // One more than fits isn't worth a "+1 more" in its place.
                const fits = dayEntries.length > MONTH_DAY_MAX + 1 ? dayEntries.slice(0, MONTH_DAY_MAX) : dayEntries;
                const hiddenTrouble = dayEntries.slice(fits.length).some((e) => attentionOf(e).length > 0);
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
                      <DayEntries entries={fits} colors={colors} dragKey={dragging?.entry.key ?? null} {...entryProps} />
                      {fits.length < dayEntries.length && (
                        <button type="button" className="calendar-more" aria-label={`${dayEntries.length - fits.length} more on ${formatDateLong(date)}${hiddenTrouble ? ", with something that needs you" : ""}`} onClick={() => show("week", date)}>
                          +{dayEntries.length - fits.length} more
                          {hiddenTrouble && <LuTriangleAlert className="calendar-attention" aria-hidden="true" />}
                        </button>
                      )}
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
          tabIndex={0}
          onScroll={(e) => {
            const height = e.currentTarget.querySelector<HTMLElement>(".calendar-week-body")!.offsetHeight;
            weekScroll.current = { from: range.from, minute: weekRangeStart + (e.currentTarget.scrollTop / height) * weekTotalMinutes };
          }}
          className={`calendar-week${weekDrag ? " is-dragging" : ""}`}
          role="region"
          aria-label={`Week of ${formatDateShort(range.from)}`}
          data-start-hour={weekHours.startHour}
          data-end-hour={weekHours.endHour}
          style={{ "--week-hours": weekHours.endHour - weekHours.startHour } as CSSProperties}
        >
          <div className="calendar-week-top">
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
                        <DayEntries entries={allDay} colors={colors} dragKey={dragging?.entry.key ?? null} {...entryProps} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="calendar-week-body">
            <div className="calendar-week-hours" aria-hidden="true">
              {Array.from({ length: weekHours.endHour - weekHours.startHour }, (_, i) => weekHours.startHour + i).map((hour) => (
                <span key={hour} className="calendar-week-hour-label" style={{ top: `${((hour - weekHours.startHour) / (weekHours.endHour - weekHours.startHour)) * 100}%` }}>
                  {clockShort(formatClock(hour * 60))}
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
                      />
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
                      {...entryProps}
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
            .filter((date) => (byDate.get(date) ?? []).some((e) => e.kind !== "study"))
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
                    <DayEntries full entries={(byDate.get(date) ?? []).filter((e) => e.kind !== "study")} colors={colors} dragKey={dragging?.entry.key ?? null} {...entryProps} />
                  </div>
                </li>
              );
            })}
        </ol>
      )}

      {plan && entries.every((e) => e.kind === "study") && (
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
