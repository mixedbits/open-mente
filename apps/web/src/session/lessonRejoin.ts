import * as api from "../api.ts";
import type { TutorRejoin } from "../TutorDrawer.tsx";

/**
 * A lesson tutor's turns as its panel follows them back (JB1): the one under way, or the last when it failed, and its
 * events to the end. `onLessonChanged`: the change it made, with the lesson as it is now. `reload`: the lesson as kept,
 * read when a turn ended before the panel listened (its change wasn't sent to it); null when it can't be read.
 */
export function lessonRejoin(sessionId: string, onLessonChanged: (next: api.SessionView) => void, reload: () => Promise<api.SessionView | null>): TutorRejoin {
  return {
    current: () => api.getLessonTurn(sessionId),
    follow: async (turnId, onDelta, showing) => {
      let change: api.LessonChangeMade | undefined;
      const onChange = (made: api.LessonChangeMade, next: api.SessionView) => {
        change = made;
        onLessonChanged(next);
      };
      const end = await api.followLessonTurn(sessionId, turnId, { onDelta, onChecking: showing.onChecking, onChanging: showing.onChanging, onQueued: showing.onQueued, onChange }, showing.signal);
      if (change) return { end, change };
      // Ended before the panel listened: the lesson as kept, in case the turn changed it.
      if (end.ended === "done") {
        const kept = await reload().catch(() => null);
        if (kept) onLessonChanged(kept);
      }
      return { end };
    },
  };
}
