import type { CalendarClass, CalendarDay, CalendarEvent, CalendarPlan, ClassMiss, Goal, Slot } from "./api.ts";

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

export interface GoalOption {
  slug: string;
  statement: string;
  color: string;
}

/** The goals with something to filter by (active, or with studied classes in the plan), each with its color. */
export function calendarGoals(goals: readonly Goal[], plan: CalendarPlan | null): GoalOption[] {
  const inPlan = new Set<string>();
  if (plan) for (const c of plan.classes) inPlan.add(c.goalSlug);
  if (plan) for (const e of plan.events) inPlan.add(e.goalSlug);
  const all = goals.filter((g) => !g.space);
  const colorBySlug = new Map<string, string>();
  let colorIndex = 0;
  for (const g of all) if (!colorBySlug.has(g.slug)) colorBySlug.set(g.slug, PALETTE[colorIndex++ % PALETTE.length]!);
  const list = new Map<string, { slug: string; statement: string }>();
  for (const g of all) {
    if (g.status === "active" || inPlan.has(g.slug)) list.set(g.slug, { slug: g.slug, statement: g.statement });
  }
  if (plan) {
    for (const item of [...plan.classes, ...plan.events]) {
      if (!list.has(item.goalSlug) && !colorBySlug.has(item.goalSlug)) colorBySlug.set(item.goalSlug, PALETTE[colorIndex++ % PALETTE.length]!);
      if (!list.has(item.goalSlug)) list.set(item.goalSlug, { slug: item.goalSlug, statement: item.goalStatement });
    }
  }
  return [...list.values()]
    .sort((a, b) => a.statement.localeCompare(b.statement) || a.slug.localeCompare(b.slug))
    .map((g) => ({ ...g, color: colorBySlug.get(g.slug) ?? PALETTE[0]! }));
}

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
export function calendarEntries(
  plan: CalendarPlan | null,
  slots: readonly Slot[],
  range: Pick<CalendarRange, "days">,
  hiddenGoals: ReadonlySet<string> = new Set(),
): CalendarEntry[] {
  const days = new Set(range.days);
  const entries: CalendarEntry[] = [];
  if (plan) {
    for (const c of plan.classes) {
      if (hiddenGoals.has(c.goalSlug)) continue;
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
      if (hiddenGoals.has(e.goalSlug) || !days.has(e.date)) continue;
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
