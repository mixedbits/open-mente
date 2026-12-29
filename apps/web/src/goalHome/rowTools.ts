import type { LessonLength, ConceptView, GoalEstimate, GoalSummary, QueueItem } from "../api.ts";
import type { useBreakDown, useSameAs } from "./conceptChanges.ts";
import type { useLessonRows } from "./useLessonRows.ts";

/** "Build it again" (QF1): the concept whose lesson is to be built again, and the focus typed for the new one. */
export interface BuildAgain {
  id: string;
  focus: string;
  /** The length picked for it (LL1), kept once it is asked for; undefined: as it is. */
  length?: LessonLength | null;
  /** The lesson there is was built by the queue and never started: the new one takes its place at once. */
  replacedAtOnce: boolean;
  /** Sent, waiting for the queue's answer. */
  busy?: boolean;
  /** Why the queue refused it; the panel stays open with what was typed. */
  error?: string | null;
}

/** What a concept's row reads and can do: the page's state for the rows, and the ways out of the page. */
export interface RowTools {
  goal: GoalSummary["goal"];
  /** The one concept that is "Up next". */
  next: ConceptView | undefined;
  byId: Map<string, ConceptView>;
  estimate: GoalEstimate | null;
  /** The latest finished lesson on each concept (LS1). */
  lastLesson: Map<string, string>;
  lessons: ReturnType<typeof useLessonRows>;
  breakDown: ReturnType<typeof useBreakDown>;
  sameAs: ReturnType<typeof useSameAs>;
  buildAgain: { again: BuildAgain | null; setAgain: (again: BuildAgain | null) => void };
  /** A concept the calendar opened (CAL2): its row is marked. */
  focusConceptId?: string | null;
  /** Returns whether it worked. */
  asOneConcept: (conceptId: string) => Promise<boolean>;
  ownRoadmap: (id: string) => Promise<void>;
  /** A concept whose due cards are being reviewed on its row. */
  reviewing: string | null;
  setReviewing: (id: string | null) => void;
  onChanged: () => void;
  onOpenGoal: (slug: string) => void;
  onStudy: (concept: { id: string; title: string }) => void;
  onPractice: (conceptId: string) => void;
  onReadLesson: ((sessionId: string) => void) | undefined;
  onStartQueued: ((item: QueueItem) => void) | undefined;
}
