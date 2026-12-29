import { useEffect, useState } from "react";
import * as api from "../api.ts";
import type { Estimate, LessonMode, LessonQueueView, PromptChoice, QueueItem, SessionView } from "../api.ts";
import { BuildLessonForm } from "../BuildLessonForm.tsx";
import { Modal } from "../Modal.tsx";
import { useQueue } from "../queueContext.ts";
import { isLesson, itemProgress } from "../queueItems.ts";
import { QueueProgress } from "../QueueProgress.tsx";

// Another lesson in place of the one on the page (RM1), asked for in the lesson: "New lesson…" in its tools, "Make a
// different lesson…" before it is started. It is built through the queue as from the concept's row (QL1), and this
// lesson stays until the new one is started.

/** The queue's lesson that is to replace this one, unless this is that lesson, opened and not started yet. */
export function replacementOf(queue: LessonQueueView | null, slug: string, session: SessionView): QueueItem | null {
  const conceptId = session.blueprint.focus?.conceptId;
  if (!conceptId) return null;
  return queue?.items.find((i) => isLesson(i) && !!i.rebuild && i.goalSlug === slug && i.conceptId === conceptId && i.sessionId !== session.id) ?? null;
}

/** The dialog it is asked for in: over the lesson, so the learner's place in it is kept. */
export function NewLessonDialog({ slug, session, estimate, onBuild, onClose }: {
  slug: string;
  session: SessionView;
  estimate: Estimate | undefined;
  onBuild: (focus: string | null, prompt?: PromptChoice) => Promise<string | null>;
  onClose: () => void;
}) {
  // How long the concept's lessons are (LL1): not offered until it is read.
  const [length, setLength] = useState<LessonMode["length"]>(null);
  useEffect(() => {
    let live = true;
    api
      .getLessonMode(session.id)
      .then((m) => live && setLength(m.length ?? null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [session.id]);
  const focus = session.blueprint.focus;
  if (!focus) return null;
  const underWay = session.status === "active";
  return (
    <Modal title={underWay ? "New lesson" : "Make a different lesson"} keep onClose={onClose}>
      <p className="muted">
        A new lesson on <strong>{focus.title}</strong>, in place of this one. {underWay ? "Keep going here while it's built: this lesson is thrown away only when you start the new one, and what you answered stays counted." : "You can still start this one until you start the new one."}
      </p>
      <BuildLessonForm goal={slug} concept={{ id: focus.conceptId, title: focus.title, lessonLength: length?.lessonLength, autoLength: length?.autoLength }} rebuild estimate={estimate} cancelLabel="Keep this lesson" onBuild={onBuild} onClose={onClose} />
    </Modal>
  );
}

/** Over the lesson while the one to replace it is on its way: how far it is, then Start, or Try again. */
export function NewLessonLine({ item, onStart }: { item: QueueItem; onStart: (item: QueueItem) => void }) {
  const { queue, queueChanged } = useQueue();
  const [error, setError] = useState<string | null>(null);
  const retry = () => {
    setError(null);
    api.retryQueuedLesson(item.id).then(queueChanged, (e: Error) => setError(e.message));
  };
  return (
    <div className="alert muted-alert new-lesson-line" role="status">
      {item.state === "ready" && <span>Your new lesson is ready. Starting it replaces this one.</span>}
      {item.state === "failed" && <span>Your new lesson couldn't be built. This one is as it was.</span>}
      {(item.state === "waiting" || item.state === "building") && <span>New lesson: <QueueProgress {...itemProgress(queue!, item)} /></span>}
      {item.state === "ready" && <button type="button" className="btn small" onClick={() => onStart(item)}>Open the new lesson</button>}
      {item.state === "failed" && <button type="button" className="btn secondary small" onClick={retry}>Try again</button>}
      {error && <span className="error-text" role="alert">{error}</span>}
    </div>
  );
}
