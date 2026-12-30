import type { CalendarClass, CalendarDay, CalendarEvent, CalendarPlan, ClassMiss, Goal, Slot, WeekPlan } from "./api.ts";

export type CalendarMode = "month" | "week" | "list";

export type EntryKind = "planned" | "studied" | "to_plan" | "homework" | "exam" | "due" | "deadline" | "study";

export interface CalendarEntry {
  key: string;
  date: string;
  start: string | null;
  minutes: number | null;
  kind: EntryKind;
  title: string;
  goalSlug: string | null;
  goalStatement: string | null;
  late: ClassMiss[];
  locked: boolean;
  class?: CalendarClass;
  event?: CalendarEvent;
}

export const DAY_MS = 86_400_000;
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad2 = (n: number) => String(n).padStart(2, "0");
const parseUTC = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};
const localNoon = (date: string): Date => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
};
const dateOfLocal = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** Today, YYYY-MM-DD in this computer's time zone. */
export const todayLocal = (now: Date = new Date()): string => dateOfLocal(now);

/** Today, YYYY-MM-DD in the learner's time zone (the one the scheduler plans in, CAL1/CAL2). */
export function todayInTimezone(timezone: string | null | undefined, now: Date = new Date()): string {
  if (!timezone) return todayLocal(now);
  try {
    const fmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    const p = Object.fromEntries(fmt.formatToParts(now).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  } catch {
    return todayLocal(now);
  }
}

export function addDays(date: string, n: number): string {
  return new Date(parseUTC(date) + n * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, as study times use. */
export const weekdayOf = (date: string): number => new Date(parseUTC(date)).getUTCDay();

export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${pad2(nm)}-${pad2(Math.min(d, last))}`;
}

export interface CalendarRange {
  from: string;
  to: string;
  days: string[];
  /** The month shown in the month view (YYYY-MM), else null. */
  month: string | null;
  monthLabel: string;
}

/** The days the page asks the API for, and shows: a month's weeks, a week, or the next 30 days. */
export function calendarRange(mode: CalendarMode, anchor: string): CalendarRange {
  if (mode === "week") {
    const from = addDays(anchor, -weekdayOf(anchor));
    const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const to = days[6]!;
    const partial = { from, to, days, month: null };
    return { ...partial, monthLabel: rangeTitle("week", partial) };
  }
  if (mode === "list") {
    const days = Array.from({ length: 30 }, (_, i) => addDays(anchor, i));
    const to = days[29]!;
    const partial = { from: anchor, to, days, month: null };
    return { ...partial, monthLabel: rangeTitle("list", partial) };
  }
  const [y, m] = anchor.split("-").map(Number) as [number, number];
  const first = `${y}-${pad2(m)}-01`;
  const from = addDays(first, -weekdayOf(first));
  const days = Array.from({ length: 42 }, (_, i) => addDays(from, i));
  const to = days[41]!;
  const month = `${y}-${pad2(m)}`;
  const monthLabel = `${MONTHS[m - 1]} ${y}`;
  return { from, to, days, month, monthLabel };
}

export function rangeTitle(mode: CalendarMode, range: Pick<CalendarRange, "from" | "to" | "month">): string {
  if (mode === "month" && range.month) {
    const [y, m] = range.month.split("-").map(Number) as [number, number];
    return `${MONTHS[m - 1]} ${y}`;
  }
  const a = localNoon(range.from);
  const b = localNoon(range.to);
  const sameYear = a.getFullYear() === b.getFullYear();
  const left = `${MONTHS[a.getMonth()]} ${a.getDate()}${sameYear ? "" : `, ${a.getFullYear()}`}`;
  const right = `${MONTHS[b.getMonth()]} ${b.getDate()}, ${b.getFullYear()}`;
  return `${left} – ${right}`;
}

export function shiftAnchor(mode: CalendarMode, anchor: string, direction: -1 | 1): string {
  if (mode === "month") return addMonths(anchor, direction);
  if (mode === "week") return addDays(anchor, 7 * direction);
  return addDays(anchor, 30 * direction);
}

export function formatDateLong(date: string): string {
  return localNoon(date).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

export function formatDateShort(date: string): string {
  const d = localNoon(date);
  return `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}`;
}

export function dayNumber(date: string): number {
  return localNoon(date).getDate();
}

const PALETTE = ["#2563eb", "#b45309", "#047857", "#7c3aed", "#be123c", "#0e7490", "#a21caf", "#4d7c0f", "#c2410c", "#1d4ed8"];

export function goalColors(goals: readonly Goal[], plan: CalendarPlan | null): Map<string, string> {
  const map = new Map<string, string>();
  let i = 0;
  const all = goals.filter((g) => !g.space);
  for (const g of all) if (!map.has(g.slug)) map.set(g.slug, PALETTE[i++ % PALETTE.length]!);
  if (plan) {
    const extra = [...new Set([...plan.classes.map((c) => c.goalSlug), ...plan.events.map((e) => e.goalSlug)])].sort();
    for (const slug of extra) if (!map.has(slug)) map.set(slug, PALETTE[i++ % PALETTE.length]!);
  }
  return map;
}

const KIND_ORDER: Record<EntryKind, number> = {
  study: 0,
  planned: 1,
  studied: 1,
  to_plan: 2,
  homework: 3,
  exam: 3,
  due: 3,
  deadline: 3,
};

/** Every entry on the page: classes and given dates for goals shown, plus the learner's weekly study times. */
export function calendarEntries(plan: CalendarPlan | null, slots: readonly Slot[], range: Pick<CalendarRange, "days">): CalendarEntry[] {
  const days = new Set(range.days);
  const entries: CalendarEntry[] = [];
  if (plan) {
    for (const c of plan.classes) {
      const kind: EntryKind = c.status === "planned" ? "planned" : c.status === "studied" ? "studied" : "to_plan";
      c.days.forEach((d: CalendarDay, i: number) => {
        if (!days.has(d.date)) return;
        entries.push({
          key: `class:${c.id}:${i}`,
          date: d.date,
          start: d.start,
          minutes: c.status === "to_plan" ? null : d.minutes,
          kind,
          title: c.title,
          goalSlug: c.goalSlug,
          goalStatement: c.goalStatement,
          late: c.late,
          locked: c.locked === true,
          class: c,
        });
      });
    }
    for (const e of plan.events) {
      if (!days.has(e.date)) continue;
      entries.push({
        key: `event:${e.id}`,
        date: e.date,
        start: null,
        minutes: null,
        kind: e.kind,
        title: e.title,
        goalSlug: e.goalSlug,
        goalStatement: e.goalStatement,
        late: [],
        locked: false,
        event: e,
      });
    }
  }
  for (const date of range.days) {
    const wd = weekdayOf(date);
    const daySlots = slots
      .map((s, i) => ({ ...s, i }))
      .filter((s) => s.weekday === wd)
      .sort((a, b) => a.start.localeCompare(b.start) || a.i - b.i);
    for (const s of daySlots) {
      entries.push({
        key: `study:${date}:${s.start}:${s.minutes}:${s.i}`,
        date,
        start: s.start,
        minutes: s.minutes,
        kind: "study",
        title: "Study time",
        goalSlug: null,
        goalStatement: null,
        late: [],
        locked: false,
      });
    }
  }
  entries.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.start ?? "24:00").localeCompare(b.start ?? "24:00") ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.title.localeCompare(b.title) ||
      a.key.localeCompare(b.key),
  );
  return entries;
}

export function entriesByDate(entries: readonly CalendarEntry[]): Map<string, CalendarEntry[]> {
  const map = new Map<string, CalendarEntry[]>();
  for (const e of entries) {
    const list = map.get(e.date) ?? [];
    list.push(e);
    map.set(e.date, list);
  }
  return map;
}

export function entryTime(entry: Pick<CalendarEntry, "start" | "minutes">): string | null {
  if (!entry.start) return null;
  return entry.minutes ? `${entry.start} · ${entry.minutes} min` : entry.start;
}

export const KIND_LABEL: Record<EntryKind, string> = {
  planned: "Planned class",
  studied: "Studied",
  to_plan: "To be planned",
  homework: "Homework due",
  exam: "Exam",
  due: "Due",
  deadline: "Deadline",
  study: "Study time",
};

/** Where a click on an entry goes: its class's concept, its homework assignment, its goal, or study times. */
export function entryOpenTarget(entry: CalendarEntry): { study: true } | { slug: string; target?: { conceptId?: string | null; assignmentId?: number | null } } | null {
  if (entry.kind === "study") return { study: true };
  if (entry.event) {
    if (entry.event.kind === "homework" && entry.event.assignmentId !== undefined) {
      return { slug: entry.event.goalSlug, target: { assignmentId: entry.event.assignmentId, conceptId: entry.event.conceptId ?? null } };
    }
    if (entry.event.conceptId) return { slug: entry.event.goalSlug, target: { conceptId: entry.event.conceptId } };
    return { slug: entry.event.goalSlug };
  }
  if (entry.class) {
    return {
      slug: entry.class.goalSlug,
      ...(entry.class.conceptId ? { target: { conceptId: entry.class.conceptId } } : {}),
    };
  }
  return null;
}

/** Minutes from midnight of a local HH:MM clock time. */
export function parseClock(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** HH:MM for minutes from midnight (clamped to the day). */
export function formatClock(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

/** Round minutes to the nearest drag step (15 minutes by default). */
export function snapMinutes(minutes: number, step = 15): number {
  return Math.round(minutes / step) * step;
}

/** A timed entry with a start and a length (not study time, which is drawn behind the grid). */
export function isTimedEntry(entry: Pick<CalendarEntry, "kind" | "start" | "minutes">): boolean {
  return entry.kind !== "study" && !!entry.start && entry.minutes !== null && entry.minutes > 0;
}

export interface DayBlockLayout {
  key: string;
  entry: CalendarEntry;
  /** Minutes from midnight. */
  startMin: number;
  endMin: number;
  /** Minutes from midnight (the same as startMin / endMin): where the block sits in the day. */
  top: number;
  height: number;
  /** 0-based column within its overlap cluster, and how many columns that cluster uses. */
  column: number;
  columns: number;
}

/**
 * Layout the timed classes and events of one week-grid day (CAL11). Entries that overlap in time are put
 * side by side with greedy interval columns inside each connected cluster; a cluster with no overlaps
 * takes the full width (column 0 of 1). Study times, all-day entries and entries without a length are left out.
 */
export function layoutDay(entries: readonly CalendarEntry[]): DayBlockLayout[] {
  const timed = entries
    .filter(isTimedEntry)
    .map((entry) => {
      const startMin = Math.max(0, Math.min(24 * 60, parseClock(entry.start!)));
      // A studied class can carry a huge recorded length (a session left open); draw it as at most 8 hours.
      const displayMinutes = entry.kind === "studied" ? Math.min(entry.minutes ?? 0, STUDIED_DISPLAY_CAP_MIN) : (entry.minutes ?? 0);
      const endMin = Math.max(startMin, Math.min(24 * 60, startMin + displayMinutes));
      return { entry, startMin, endMin };
    })
    .filter((item) => item.endMin > item.startMin)
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin || a.entry.key.localeCompare(b.entry.key));

  const placed: DayBlockLayout[] = [];
  let cluster: typeof timed = [];
  let clusterEnd = -1;

  const flush = () => {
    if (!cluster.length) return;
    const columnEnds: number[] = [];
    const assigned: { item: (typeof timed)[number]; column: number }[] = [];
    for (const item of cluster) {
      let column = columnEnds.findIndex((end) => end <= item.startMin);
      if (column === -1) {
        column = columnEnds.length;
        columnEnds.push(item.endMin);
      } else {
        columnEnds[column] = item.endMin;
      }
      assigned.push({ item, column });
    }
    const columns = columnEnds.length;
    for (const { item, column } of assigned) {
      placed.push({
        key: item.entry.key,
        entry: item.entry,
        startMin: item.startMin,
        endMin: item.endMin,
        top: item.startMin,
        height: item.endMin - item.startMin,
        column,
        columns,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of timed) {
    if (cluster.length && item.startMin >= clusterEnd) flush();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  flush();
  return placed;
}

/** The most a studied block is drawn as in the week grid (its recorded minutes can be huge). */
export const STUDIED_DISPLAY_CAP_MIN = 8 * 60;

/**
 * The hours the week grid shows (CAL11): from an hour before the earliest timed entry or study time
 * to an hour after the latest end, clamped to 0–24; 8:00–20:00 when nothing has a time.
 * A studied class longer than the display cap (a session left open) is left out, so it cannot
 * stretch the whole grid to 24 hours; ordinary studied classes and all planned entries still count.
 */
export function weekHourRange(entries: readonly CalendarEntry[]): { startHour: number; endHour: number } {
  let earliest = Infinity;
  let latest = -Infinity;
  for (const entry of entries) {
    if (entry.kind === "studied" && (entry.minutes ?? 0) > STUDIED_DISPLAY_CAP_MIN) continue;
    if (!entry.start || entry.minutes === null || entry.minutes <= 0) continue;
    const start = parseClock(entry.start);
    earliest = Math.min(earliest, start);
    latest = Math.max(latest, start + entry.minutes);
  }
  if (!Number.isFinite(earliest) || !Number.isFinite(latest)) return { startHour: 8, endHour: 20 };
  const startHour = Math.max(0, Math.floor(earliest / 60) - 1);
  const endHour = Math.min(24, Math.ceil(latest / 60) + 1);
  return { startHour, endHour: Math.max(endHour, startHour + 1) };
}

export interface MoveTimeDefaults {
  start: string;
  minutes: number;
}

export interface MoveTimeOptions {
  /** The start and length of the occurrence being dragged, when known. */
  start?: string | null;
  minutes?: number | null;
}

/**
 * Where a class starts and how long it lasts when moved to a day (CAL11): its chosen time, else the
 * target day's existing start, else that day's first study slot, else the dragged occurrence's start,
 * else its first planned day's start, else 18:00. Minutes go chosen, the target day's existing length,
 * the class's minutes, the dragged occurrence's minutes, else 60.
 */
export function defaultMoveTime(
  cls: Pick<CalendarClass, "chosen" | "days" | "minutes">,
  slots: readonly Slot[],
  date: string,
  occurrence?: MoveTimeOptions,
): MoveTimeDefaults {
  const day = cls.days.find((d) => d.date === date);
  const slot = slots
    .filter((s) => s.weekday === weekdayOf(date))
    .sort((a, b) => a.start.localeCompare(b.start))[0];
  // On another day its study time wins over the time the class had: moving a Monday 6 PM class to a Tuesday
  // whose study time is 10 AM uses 10 AM, as choosing just the day always did. The dragged occurrence comes next.
  const start = cls.chosen?.start ?? day?.start ?? slot?.start ?? occurrence?.start ?? cls.days[0]?.start ?? "18:00";
  const minutes = cls.chosen?.minutes ?? day?.minutes ?? cls.minutes ?? occurrence?.minutes ?? 60;
  return { start, minutes };
}

/** What **Prepare my week** explains before it lists anything (BA3). */
export const PREPARE_WEEK_EXPLANATION =
  "Builds the lessons for your classes in the next seven days ahead of time, so they are ready before class. It doesn't move or reschedule any classes.";

export interface PrepareWeekCopy {
  summary: string;
  /** The plain line under the summary: all ready, no classes, or what is being prepared now. */
  note: string;
  /** Null when nothing needs building: only Close is offered, never a disabled "Prepare 0 lessons". */
  prepareLabel: string | null;
}

/** The words in **Prepare my week** for its counts, what is being made and its nothing-to-build state (BA3). */
export function prepareWeekCopy(week: Pick<WeekPlan, "classes" | "toBuild">, options: { done?: number | null; busy?: boolean } = {}): PrepareWeekCopy {
  const count = week.classes.length;
  if (count === 0) return { summary: "No classes in the next seven days.", note: "", prepareLabel: null };
  const ready = week.classes.filter((c) => c.status?.state === "ready").length;
  const making = week.classes.filter((c) => c.status?.state === "making").length;
  const queued = week.classes.filter((c) => c.status?.state === "waiting" && c.status?.message === "Waiting for its turn").length;
  const inProgress = making + queued;
  const failed = week.classes.filter((c) => c.status?.state === "failed").length;
  const cannot = week.classes.filter((c) => c.cannot).length;
  const toBuild = week.toBuild;
  const parts: string[] = [];
  if (ready > 0) parts.push(`${ready} ready`);
  if (inProgress > 0) parts.push(`${inProgress} being made`);
  if (failed > 0) parts.push(`${failed} failed`);
  const others = Math.max(0, toBuild - failed);
  if (others > 0) parts.push(`${others} to build`);
  if (cannot > 0) parts.push(`${cannot} can’t be made`);
  const summary = `Next seven days: ${count} class${count === 1 ? "" : "es"}${parts.length ? ` · ${parts.join(" · ")}` : ""}.`;
  const note =
    inProgress > 0
      ? `Preparing ${inProgress} lesson${inProgress === 1 ? "" : "s"} now — this window updates as they finish.`
      : failed > 0
        ? "Some lessons couldn’t be made; try again below."
        : toBuild === 0
          ? "All lessons for the next seven days are ready."
          : "";
  const prepareLabel = toBuild === 0 ? null : options.busy ? "Starting…" : failed === toBuild ? `Try ${toBuild} lesson${toBuild === 1 ? "" : "s"} again` : `Prepare ${toBuild} lesson${toBuild === 1 ? "" : "s"}`;
  return { summary, note, prepareLabel };
}
