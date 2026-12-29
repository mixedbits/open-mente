import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { calendarInRange, planCalendar, previewCalendar, type CalendarChanges, type CalendarOptions, type ChosenDay } from "../calendar/engine.ts";
import type { Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

export interface CalendarDeps {
  store?: Store;
}

const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d);
  }, "That isn't a date.");

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM.");

const SlotSchema = z.strictObject({
  weekday: z.number().int().min(0).max(6),
  start: Time,
  minutes: z.number().int().min(5).max(720),
});

const ChosenSchema = z.strictObject({
  date: Day,
  start: Time.nullish(),
  minutes: z.number().int().min(5).max(720).nullish(),
});

const ChangesSchema = z.strictObject({
  slots: z.array(SlotSchema).max(28).optional(),
  hours: z.record(z.string().min(1).max(64), z.number().positive().max(80)).optional(),
  chosen: z.record(z.string().min(1).max(64), ChosenSchema.nullable()).optional(),
});

const PreviewBody = z.strictObject({
  from: Day.optional(),
  to: Day.optional(),
  changes: ChangesSchema,
});

const parseDate = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};
const addDays = (date: string, n: number): string => new Date(parseDate(date) + n * 86_400_000).toISOString().slice(0, 10);

/** Today's local date in the learner's time zone. */
function localToday(timezone: string): string {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    fmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  }
  const p = Object.fromEntries(fmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

function rangeDefault(store: Store, from: string | null, to: string | null): { from: string; to: string } {
  const learner = store.currentLearner();
  if (!learner) throw new HttpError(409, "profile_required", "Set up your profile first.");
  const today = localToday(learner.timezone);
  const start = from ?? today;
  const end = to ?? addDays(start, 30);
  if (start > end) throw new HttpError(400, "invalid", "The end of the range is before its start.");
  return { from: start, to: end };
}

function cleanChanges(input: z.infer<typeof ChangesSchema>): CalendarChanges {
  return {
    ...(input.slots ? { slots: input.slots } : {}),
    ...(input.hours ? { hours: input.hours } : {}),
    ...(input.chosen
      ? {
          chosen: Object.fromEntries(
            Object.entries(input.chosen).map(([id, c]) => {
              if (c === null) return [id, null];
              const day: ChosenDay = { date: c.date, ...(c.start !== undefined ? { start: c.start } : {}), ...(c.minutes !== undefined ? { minutes: c.minutes } : {}) };
              return [id, day];
            }),
          ),
        }
      : {}),
  };
}

/**
 * `/api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` (CAL1): every class and given date in a range of days, planned by code
 * from the learner's state; and `/api/calendar/preview` (POST `{ from?, to?, changes }`): what a change would move.
 */
export async function handleCalendar(deps: CalendarDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (path !== "/api/calendar" && path !== "/api/calendar/preview") return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "The calendar isn't available.");
  const method = req.method ?? "GET";
  if (path === "/api/calendar") {
    if (method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    const url = new URL(req.url ?? "/", "http://localhost");
    const rawFrom = url.searchParams.get("from");
    const rawTo = url.searchParams.get("to");
    if (rawFrom !== null && !Day.safeParse(rawFrom).success) throw new HttpError(400, "invalid", "That isn't a date.");
    if (rawTo !== null && !Day.safeParse(rawTo).success) throw new HttpError(400, "invalid", "That isn't a date.");
    const { from, to } = rangeDefault(store, rawFrom, rawTo);
    const options: CalendarOptions = {};
    const plan = planCalendar(store, options);
    sendJson(res, 200, { from, to, calendar: calendarInRange(plan, from, to) });
    return true;
  }
  if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  const body = PreviewBody.parse(await readJsonBody(req));
  const { from, to } = rangeDefault(store, body.from ?? null, body.to ?? null);
  const changes = cleanChanges(body.changes);
  const preview = previewCalendar(store, {}, changes);
  sendJson(res, 200, {
    from,
    to,
    preview: { plan: calendarInRange(preview.plan, from, to), moved: preview.moved },
  });
  return true;
}
