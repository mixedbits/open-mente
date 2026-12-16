import type { BandId } from "../learner/band.ts";
import type { WorksheetHeader } from "../state/store-types.ts";

/** One problem as it goes on the sheet: what the learner is shown (never the answer), and its answer for the key. */
export interface SheetItem {
  type: string;
  prompt: string;
  /** Multiple choice. */
  options?: string[] | undefined;
  /** Chronology: the events, in the order they are shown. */
  events?: string[] | undefined;
  /** Code: where to start from. */
  starter?: string | undefined;
  /** A passage to revise. */
  passage?: string | undefined;
  /** Balancing an equation. */
  reactants?: string[] | undefined;
  products?: string[] | undefined;
  /** A brief's length. */
  minWords?: number | undefined;
  maxWords?: number | undefined;
  /** The answer, for the key (Markdown with LaTeX). */
  key: string;
}

export interface Sheet {
  title: string;
  code: string;
  /** What the header says besides the title (WH1); left out, the default (a name and a date, and the grade note). */
  header?: WorksheetHeader;
  /** "grade 4", or null when the goal has none. */
  gradeLabel: string | null;
  band: BandId | null;
  language: string;
  items: SheetItem[];
}
