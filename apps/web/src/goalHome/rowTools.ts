import type { ConceptView, GoalEstimate, GoalSummary, QueueItem } from "../api.ts";
import type { useBreakDown, useSameAs } from "./conceptChanges.ts";
import type { useLessonRows } from "./useLessonRows.ts";

/** The panel a lesson is asked for in (QF1, RM1): the concept, and what kind of build it is. */
export interface BuildAgain {
  id: string;
  /** The concept's first (or next) lesson, one in place of the lesson there is (QL1), or a refresher. */
  kind: "new" | "again" | "refresher";
  /** The lesson there is was built by the queue and never started: the new one takes its place at once. */
  replacedAtOnce: boolean;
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
