import type { Estimate } from "../api.ts";

/** What the computer sends this page, and what the page sends back. */

export interface Question {
  key: string;
  group: string;
  prompt: string;
  typed: boolean;
  answer?: "text" | "choice" | "order";
  options?: string[];
  result?: { score: number; correct: boolean | null; feedback?: string | null } | null;
  /** Submit here grades it at once (PH4); otherwise what is sent is a draft for the computer. */
  gradable?: boolean;
  /** Graded by a model: it costs a call (shown by Submit). */
  byModel?: boolean;
  /** The steps and the answer together (PW2). */
  worked?: boolean;
  /** Its photo can be submitted as it is, graded from the picture (PH9): sent only when the grading model can see it. */
  photo?: boolean;
}

export interface Draft {
  key: string;
  text: string;
  at: string;
}
export interface Photo {
  key: string;
  at: string;
  bytes: number;
}

export interface Opened {
  title: string;
  questions: Question[];
  drafts: Draft[];
  photos?: Photo[];
  cost?: Estimate | null;
  /** A photo can be read on this phone (PH5), at this cost. */
  read?: boolean;
  readCost?: Estimate | null;
  /** What grading a photo as it is costs (PH9). */
  photoCost?: Estimate | null;
}
