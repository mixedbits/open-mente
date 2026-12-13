import { JobToast } from "../jobs.tsx";
import { QueueToast } from "../LessonQueue.tsx";
import type { AppActions } from "./actions.ts";
import type { AppState } from "./state.ts";

/** The toasts that follow the learner from page to page: the background job's, and the lesson queue's. */
export function toasts(app: AppState, actions: AppActions) {
  const { job, setJob, jobRun, jobActions, queue, queueToast, learners, setView, dismissQueued, queueChanged } = app;
  return (
    <div className="toasts">
    {job && (
      <JobToast
        job={job}
        onOpen={() => {
          setJob(null);
          jobActions.current.open();
        }}
        onCancel={() => {
          jobRun.current++;
          setJob(null);
          jobActions.current.cancel();
        }}
        onRetry={() => jobActions.current.retry()}
        onDismiss={() => setJob(null)}
      />
    )}
    {queue && queueToast && (
      <QueueToast
        key={`${queueToast.id}:${queueToast.state}`}
        item={queueToast}
        view={queue}
        learners={learners}
        onStart={actions.startQueued}
        onOpenQueue={() => setView("queue")}
        onDismiss={dismissQueued}
        onChanged={queueChanged}
      />
    )}
    </div>
  );
}
