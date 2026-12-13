import { createContext, useContext } from "react";
import type { LessonQueueView } from "./api.ts";

/** The queue as the app last read it, for a page that follows an item of its own (a goal's roadmap, QP1). */
export interface QueueAccess {
  queue: LessonQueueView | null;
  /** The queue changed from the page: the toast and the count show it at once. */
  queueChanged: (view: LessonQueueView) => void;
}

export const QueueContext = createContext<QueueAccess>({ queue: null, queueChanged: () => {} });
export const useQueue = () => useContext(QueueContext);
