import { QueueToast } from "../LessonQueue.tsx";
import type { AppActions } from "./actions.ts";
import type { AppState } from "./state.ts";

/** The toast that follows the learner from page to page: the queue's, for everything built in the background. */
export function toasts(app: AppState, actions: AppActions) {
  const { queue, queueToast, learners, setView, dismissQueued, queueChanged, showOutput } = app;
  if (!queue || !queueToast) return null;
  return (
    <QueueToast
      key={`${queueToast.id}:${queueToast.state}`}
      item={queueToast}
      view={queue}
      learners={learners}
      onStart={actions.startQueued}
      onOpenQueue={() => setView("queue")}
      // Its model output is shown on the Queue page, under the item (QO1).
      onShowOutput={() => {
        showOutput(queueToast.id);
        setView("queue");
      }}
      onDismiss={dismissQueued}
      onChanged={queueChanged}
    />
  );
}
