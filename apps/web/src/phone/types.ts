import type { Estimate } from "../api.ts";
import type { GeometryDrawn } from "../MathText.tsx";

/** What the computer sends this page, and what the page sends back. */

export interface Question {
  key: string;
  group: string;
  prompt: string;
  typed: boolean;
  answer?: "text" | "choice" | "order";
  options?: string[];
  /** `recorded`: an exam's answer, kept with its grade held back (PH11). */
  result?: { score: number; correct: boolean | null; feedback?: string | null; recorded?: boolean } | null;
  /** Submit here grades it at once (PH4); otherwise what is sent is a draft for the computer. */
  gradable?: boolean;
  /** Graded by a model: it costs a call (shown by Submit). */
  byModel?: boolean;
  /** The steps and the answer together (PW2). */
  worked?: boolean;
  /** Its photo can be submitted as it is, graded from the picture (PH9): sent only when the grading model can see it. */
  photo?: boolean;
  /** A question of an open checkpoint or starting-point check (PH11): answered once, how it went shown on the computer when it is finished. */
  exam?: boolean;
  /** An exam's question that has been answered. */
  answered?: boolean;
  /**
   * The geometry figures in its prompt, drawn by the computer (GM2), each with the block's statements it was drawn from;
   * and its sketches' stills (SK2), marked `sketch`, and its figure blocks' (FE4), marked `figure`. Each is named (`id`);
   * one this page said it keeps comes named only (`kept`), and is shown from what it keeps.
   */
  figures?: (PhoneFigure | KeptFigure)[];
}

/** A picture of a question, drawn by the computer. */
export type PhoneFigure = GeometryDrawn & { block: string; sketch?: true; figure?: true; id: string };
/** A picture this page already has, named only. */
export type KeptFigure = { id: string; kept: true };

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
  /** The question the computer asked to be answered here (PH12); `n` changes each time one is asked. */
  asked?: Asked | null;
  /** A photo of their work can be shown to the lesson's tutor (PT1), at this cost a reply. */
  tutor?: boolean;
  tutorCost?: Estimate | null;
  /** The tutor is a lesson's, where a question can be about graded work (beside practice or a worksheet, it isn't: PT1b). */
  tutorGraded?: boolean;
  /** A photo of their notes can be kept in the goal's notebook (PT2). */
  notes?: boolean;
  /** The link is for an assignment's pages (HW1c): how many it has sent. */
  pages?: number;
  /** The link is for an assignment's questions (HW1c): what is sent goes beside their working, and nothing is graded. */
  homework?: boolean;
}

export interface Asked {
  key: string;
  n: number;
}
