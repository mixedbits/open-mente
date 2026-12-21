import { useState } from "react";
import * as api from "../api.ts";
import type { GoalSummary, PromptChoice } from "../api.ts";
import { CostHint } from "../CostEstimate.tsx";
import { ModelChoice } from "../ModelChoice.tsx";
import { Modal } from "../Modal.tsx";
import { PromptChoiceControl, PromptEditorDialog, startFor, usePromptChoice } from "../PromptChoice.tsx";
import { useQueue } from "../queueContext.ts";

/**
 * "Start the roadmap over" (destructive): what it would remove and cost, shown before confirming.
 * The dialog remembers which goal it was opened for, and only ever acts on that one. With the planner's prompt
 * chosen (PX3) as the same as last time or edited, the new roadmap is built with it at once; fresh, as before, the
 * page is back to "Build my roadmap".
 */
export function useRoadmapRedo(goal: GoalSummary["goal"], onChanged: () => void) {
  const { queueChanged } = useQueue();
  const [redo, setRedo] = useState<{ slug: string; info: api.RedoImpact | null; busy: boolean; error: string | null } | null>(null);
  async function openRedo() {
    const slug = goal.slug;
    setRedo({ slug, info: null, busy: false, error: null });
    try {
      const info = await api.getRedoImpact(slug);
      setRedo((r) => (r?.slug === slug ? { ...r, info } : r));
    } catch (e) {
      setRedo((r) => (r?.slug === slug ? { ...r, error: (e as Error).message } : r));
    }
  }
  /** What it would cost worked out again (the planner's model changed in the dialog, MI1): the rest of the dialog stays as it is. */
  async function refreshCost() {
    const slug = goal.slug;
    const info = await api.getRedoImpact(slug).catch(() => null);
    if (info) setRedo((r) => (r?.slug === slug ? { ...r, info } : r));
  }
  /** Returns why it couldn't be done, or null. */
  async function startOver(prompt?: PromptChoice): Promise<string | null> {
    if (!redo || redo.slug !== goal.slug) return null;
    setRedo((r) => (r ? { ...r, busy: true, error: null } : r));
    try {
      // One call: the choice is checked before anything is deleted.
      const done = await api.redoRoadmap(redo.slug, prompt);
      if (done.queue) queueChanged(done.queue);
      setRedo(null);
      onChanged();
      return null;
    } catch (e) {
      const message = (e as Error).message;
      setRedo((r) => (r ? { ...r, busy: false, error: message } : r));
      return message;
    }
  }
  return { redo, setRedo, openRedo, refreshCost, startOver };
}

type RoadmapRedo = ReturnType<typeof useRoadmapRedo>;

/** What starting over would remove, keep and cost. */
function RedoImpactList({ info }: { info: api.RedoImpact }) {
  return (
    <ul className="rubric">
      <li>
        {info.impact.concepts} concept{info.impact.concepts === 1 ? " is" : "s are"} removed
        {info.impact.withProgress > 0 ? `, ${info.impact.withProgress} with graded work` : ""}.
      </li>
      {(info.impact.attempts > 0 || info.impact.cards > 0 || info.impact.sessions > 0) && (
        <li>
          {info.impact.attempts} practice answer{info.impact.attempts === 1 ? "" : "s"}, {info.impact.cards} flashcard
          {info.impact.cards === 1 ? "" : "s"} and {info.impact.sessions} lesson{info.impact.sessions === 1 ? "" : "s"} go with them.
        </li>
      )}
      {info.impact.subgoals.length > 0 && (
        <li>
          {info.impact.subgoals.length === 1 ? "A topic's own roadmap is" : `${info.impact.subgoals.length} topics' own roadmaps are`} deleted too (counted
          above): {info.impact.subgoals.join("; ")}.
        </li>
      )}
      {(info.impact.covered?.length ?? 0) > 0 && (
        <li>
          {info.impact.covered!.length === 1 ? "A topic that another of your goals covers is" : `${info.impact.covered!.length} topics that other goals of yours cover are`} no
          longer covered ({info.impact.covered!.join("; ")}). Those goals and everything in them stay.
        </li>
      )}
      <li>Kept: the goal, its journal, your resources (their links to concepts are lost), and what you've spent.</li>
      <li>
        Building the new roadmap: {info.estimate ? <CostHint estimate={info.estimate} /> : "an estimate isn't available"}. Its lessons and practice
        are made again as you study.
      </li>
    </ul>
  );
}

export function RedoDialog({ redo, setRedo, startOver, onModelChanged }: { redo: NonNullable<RoadmapRedo["redo"]>; setRedo: RoadmapRedo["setRedo"]; startOver: RoadmapRedo["startOver"]; /** The planner's model changed here (MI1): its cost is worked out again. */ onModelChanged: () => void }) {
  const prompts = usePromptChoice({ kind: "plan", goal: redo.slug, conceptId: null });
  return (
    <Modal title="Start the roadmap over?" busy={redo.busy} onClose={() => setRedo(null)}>
      <p>
        <strong>This deletes your progress on this roadmap and can't be undone.</strong> A new roadmap is then planned from the goal's settings as they
        are now (you can change them first: goal, why it matters, target, starting point, document).
      </p>
      {redo.info ? (
        <RedoImpactList info={redo.info} />
      ) : (
        !redo.error && <p className="muted thinking">Checking what would be removed</p>
      )}
      <PromptChoiceControl how={prompts.how} onPick={prompts.pick} same={prompts.same} what="roadmap" learnerName={prompts.learnerName} />
      {prompts.editing && (
        <PromptEditorDialog
          target={{ kind: "plan", goal: redo.slug, conceptId: null }}
          about="a new roadmap"
          start={startFor(prompts.same)}
          same={prompts.same}
          onBuild={(choice) => startOver(choice)}
          buildLabel="Delete progress and build with this prompt"
          onClose={() => prompts.setEditing(false)}
        />
      )}
      {redo.error && <p className="error-text" role="alert">{redo.error}</p>}
      <div className="actions">
        <ModelChoice role="planner" disabled={redo.busy} onChanged={onModelChanged} />
        <button type="button" className="btn ghost" disabled={redo.busy} onClick={() => setRedo(null)} autoFocus>Keep my roadmap</button>
        <button type="button" className="btn danger" disabled={!redo.info || redo.busy} onClick={() => void startOver(prompts.choice)}>
          {redo.busy ? "Deleting…" : "Delete progress and start over"}
        </button>
      </div>
    </Modal>
  );
}
