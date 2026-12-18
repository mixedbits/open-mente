import * as api from "../api.ts";
import type { TutorRejoin } from "../TutorDrawer.tsx";

/**
 * A lesson tutor's turns as its panel follows them back (JB1): the one under way, or the last when it failed, and its
 * events to the end. `onLessonChanged`: the change it made, with the lesson as it is now.
 */
export function lessonRejoin(sessionId: string, onLessonChanged: (next: api.SessionView) => void): TutorRejoin {
  return {
    current: () => api.getLessonTurn(sessionId),
    follow: async (turnId, onDelta, showing) => {
      let change: api.LessonChangeMade | undefined;
      const onChange = (made: api.LessonChangeMade, next: api.SessionView) => {
        change = made;
        onLessonChanged(next);
      };
      const end = await api.followLessonTurn(sessionId, turnId, { onDelta, onChecking: showing.onChecking, onChanging: showing.onChanging, onQueued: showing.onQueued, onChange }, showing.signal);
      return change ? { end, change } : { end };
    },
  };
}
