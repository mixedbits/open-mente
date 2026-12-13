import { call, readEvents, send, sendAs } from "./http.ts";
import type { PracticeItem, PracticeProgress } from "./practice.ts";
import type { Band } from "./session.ts";
import type { Estimate } from "./usage.ts";

// ---------- worksheets (D103) ----------

/** A worksheet in a goal's list: how far it is done, by first answers. */
export interface WorksheetSummary {
  id: string;
  code: string;
  title: string;
  createdAt: string;
  problems: number;
  answered: number;
  right: number;
}
/** A worksheet: a fixed, ordered set of practice problems of one goal. */
export interface Worksheet {
  id: string;
  /** Short, to find it again (printed on the sheet later). */
  code: string;
  title: string;
  createdAt: string;
  goal: { slug: string; statement: string };
  band: Band | null;
  /** How many problems were asked for, when the checker let fewer through. */
  asked?: number;
  concepts: { id: string; title: string }[];
  items: (PracticeItem & { concept: string })[];
  result: { problems: number; answered: number; right: number };
}
export type WorksheetProgress = (PracticeProgress | { stage: "concept"; done: number; total: number }) & { concept?: string };
export const listWorksheets = (slug: string) => call<{ worksheets: WorksheetSummary[] }>(`/api/goals/${encodeURIComponent(slug)}/worksheets`).then((r) => r.worksheets);
export const getWorksheet = (id: string) => call<{ worksheet: Worksheet }>(`/api/worksheets/${encodeURIComponent(id)}`).then((r) => r.worksheet);
export const deleteWorksheet = (id: string) => sendAs<{ ok: true }>("DELETE", `/api/worksheets/${encodeURIComponent(id)}`, {});
/** The worksheet as a PDF (WS2): typeset, saved in the goal's folder, and that folder shown. No model is called. */
export const saveWorksheetPdf = (id: string) => send<{ file: string; folder: string; shown: boolean; /** Its formulas are shown as typed: the sheet couldn't be typeset with them drawn. */ plainMath: boolean }>("POST", `/api/worksheets/${encodeURIComponent(id)}/pdf`, {});
/** A mark made by hand on a paper worksheet. */
export type PaperMark = "right" | "partly" | "wrong";
/** Results from paper (WS3): each mark becomes that problem's first answer. Problems answered already are skipped. No model is called. */
export const saveWorksheetMarks = (id: string, marks: { itemId: string; mark: PaperMark }[]) =>
  send<{ worksheet: Worksheet; recorded: number; skipped: number }>("POST", `/api/worksheets/${encodeURIComponent(id)}/marks`, { marks });
/** What making a worksheet over this many concepts would take. */
export const worksheetEstimate = (slug: string, concepts: number, count: number) =>
  call<{ estimate: Estimate | null }>(`/api/goals/${encodeURIComponent(slug)}/worksheets/estimate?concepts=${concepts}&count=${count}`).then((r) => r.estimate);
export async function makeWorksheet(
  slug: string,
  body: { conceptIds: string[]; count: number; title: string | null; wording?: string | null },
  onEvent: (e: { type: "progress"; progress: WorksheetProgress } | { type: "done"; worksheet: Worksheet; asked: number; rejected: number } | { type: "error"; message: string }) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/goals/${encodeURIComponent(slug)}/worksheets`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `Couldn't make the worksheet (${res.status}).`);
  await readEvents(res, (name, data) => {
    if (name === "progress") onEvent({ type: "progress", progress: data as WorksheetProgress });
    else if (name === "done") onEvent({ type: "done", ...(data as { worksheet: Worksheet; asked: number; rejected: number }) });
    else if (name === "error") onEvent({ type: "error", message: (data as { message: string }).message });
  });
}
