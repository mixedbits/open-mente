import { useState } from "react";
import * as api from "./api.ts";
import type { Estimate, LessonLength, PromptChoice } from "./api.ts";
import { ActionCost } from "./CostEstimate.tsx";
import { FOCUS_PLACEHOLDER } from "./goalHome/UpNext.tsx";
import { LengthChoice } from "./LengthChoice.tsx";
import { PromptChoiceControl, PromptEditorDialog, startFor, usePromptChoice } from "./PromptChoice.tsx";

/** The concept a lesson is asked for on, and how long its lessons are (LL1; `autoLength` left out: not known, not offered). */
export interface LessonConcept {
  id: string;
  title: string;
  lessonLength?: LessonLength | null | undefined;
  autoLength?: LessonLength | undefined;
}

/**
 * A lesson asked for with options (RM1), the same form for a first lesson, a refresher and one built again (QL1), on a
 * concept's row and in the lesson. What it should focus on (QF1; left empty, no focus), how long it is (LL1) and,
 * built again (`rebuild`), the writer's prompt (PX3): fresh, the same as last time, or edited.
 */
export function BuildLessonForm({ goal, concept, rebuild, estimate, cancelLabel = "Cancel", onBuild, onLengthKept, onClose }: {
  /** The goal's slug. */
  goal: string;
  concept: LessonConcept;
  rebuild: boolean;
  /** What a lesson takes. */
  estimate: Estimate | null | undefined;
  cancelLabel?: string;
  /** Asks the queue for it: why it was refused, or null. */
  onBuild: (focus: string | null, prompt?: PromptChoice) => Promise<string | null>;
  onLengthKept?: () => void;
  onClose: () => void;
}) {
  const [focus, setFocus] = useState("");
  // The length picked, kept only when the lesson is asked for (canceled, nothing of the concept changed); undefined: as it is.
  const [length, setLength] = useState<LessonLength | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // (Only a lesson built again has a prompt from last time to go by.)
  const target = { kind: "lesson", goal, conceptId: concept.id } as const;
  const prompts = usePromptChoice(rebuild ? target : null);
  // Closed once the queue has it; refused, it stays open with what was typed and why.
  const build = async () => {
    setBusy(true);
    setError(null);
    const picked = prompts.how === "fresh" ? length : undefined;
    const refused = picked === undefined ? null : await api.setLessonLength(concept.id, picked).then(() => null, (e: Error) => e.message);
    const why = refused ?? (await onBuild(focus.trim() || null, prompts.choice));
    if (picked !== undefined && !refused) onLengthKept?.();
    if (!why) return onClose();
    setBusy(false);
    setError(why);
  };
  // An edited prompt: the focus box doesn't apply (the edit says what it is to be).
  const buildEdited = async (choice: PromptChoice) => {
    const why = await onBuild(null, choice);
    if (!why) onClose();
    return why;
  };
  return (
    <>
      <label className="field">
        <span>What should it focus on? <em>optional</em></span>
        <textarea
          rows={2}
          value={focus}
          maxLength={1000}
          placeholder={FOCUS_PLACEHOLDER}
          // Just opened: the keyboard goes where the next thing to do is.
          autoFocus
          onChange={(e) => setFocus(e.target.value)}
        />
      </label>
      {/* (The same prompt as last time asks for the length it asked for then.) */}
      {concept.autoLength && prompts.how === "fresh" && <LengthChoice conceptId={concept.id} chosen={length === undefined ? (concept.lessonLength ?? null) : length} auto={concept.autoLength} disabled={busy} onPick={setLength} />}
      {rebuild && <PromptChoiceControl how={prompts.how} onPick={prompts.pick} same={prompts.same} what="lesson" learnerName={prompts.learnerName} />}
      {prompts.editing && (
        <PromptEditorDialog
          target={target}
          about={`a new lesson for "${concept.title}"`}
          start={startFor(prompts.same)}
          same={prompts.same}
          onBuild={buildEdited}
          onClose={() => prompts.setEditing(false)}
        />
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn small" disabled={busy} onClick={() => void build()}>{rebuild ? "Build it again" : "Build this lesson"}</button>
        <ActionCost estimate={estimate} per="a lesson" />
        <button type="button" className="btn ghost small" disabled={busy} onClick={onClose}>{cancelLabel}</button>
      </div>
    </>
  );
}
