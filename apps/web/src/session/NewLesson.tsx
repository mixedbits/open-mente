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

/** What the dialog says happens to the lesson on the page. */
function whatHappens(session: SessionView, replacedAtOnce: boolean): string {
  if (session.status === "active") return "Keep going here while it's built: this lesson is thrown away only when you start the new one, and what you answered stays counted.";
  if (replacedAtOnce) return "This one is thrown away as soon as you ask for it.";
  return "You can still start this one until you start the new one.";
}

/** The dialog it is asked for in: over the lesson, so the learner's place in it is kept. */
export function NewLessonDialog({ slug, session, replacedAtOnce, estimate, onBuild, onClose }: {
  slug: string;
  session: SessionView;
  /** The lesson on the page is a new one itself, not started: the queue throws it away at once. */
  replacedAtOnce: boolean;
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
  // Asked for, and not answered yet: Escape would close it as if nothing had been.
  const [busy, setBusy] = useState(false);
  const build = async (what: string | null, prompt?: PromptChoice) => {
    setBusy(true);
    const why = await onBuild(what, prompt);
    setBusy(false);
    return why;
  };
  const focus = session.blueprint.focus;
  if (!focus) return null;
  return (
    <Modal title={session.status === "active" ? "New lesson" : "Make a different lesson"} keep busy={busy} onClose={onClose}>
      <p className="muted">
        A new lesson on <strong>{focus.title}</strong>, in place of this one. {whatHappens(session, replacedAtOnce)}
      </p>
      <BuildLessonForm goal={slug} concept={{ id: focus.conceptId, title: focus.title, lessonLength: length?.lessonLength, autoLength: length?.autoLength }} rebuild estimate={estimate} cancelLabel="Keep this lesson" onBuild={build} onClose={onClose} />
    </Modal>
  );
}

/** Over the lesson while the one to replace it is on its way: how far it is, then Open, or why it failed. */
export function NewLessonLine({ item, onStart }: { item: QueueItem; onStart: (item: QueueItem) => void }) {
  const { queue, queueChanged } = useQueue();
  const [error, setError] = useState<string | null>(null);
  const change = (view: Promise<LessonQueueView>) => {
    setError(null);
    view.then(queueChanged, (e: Error) => setError(e.message));
  };
  return (
    <div className="alert muted-alert new-lesson-line" role="status">
      {item.state === "ready" && <span>Your new lesson is ready. Starting it replaces this one.</span>}
      {item.state === "failed" && <span>Your new lesson couldn't be built{item.message ? `: ${item.message}` : "."} This one is as it was.</span>}
      {(item.state === "waiting" || item.state === "building") && <span>New lesson: <QueueProgress {...itemProgress(queue!, item)} /></span>}
      {item.state === "ready" && <button type="button" className="btn small" onClick={() => onStart(item)}>Open the new lesson</button>}
      {item.state === "failed" && (
        <span className="actions">
          <button type="button" className="btn secondary small" onClick={() => change(api.retryQueuedLesson(item.id))}>Try again</button>
          <button type="button" className="btn ghost small" onClick={() => change(api.unqueueLesson(item.id))}>Remove</button>
        </span>
      )}
      {error && <span className="error-text" role="alert">{error}</span>}
    </div>
  );
}
