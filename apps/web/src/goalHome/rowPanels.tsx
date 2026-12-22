import * as api from "../api.ts";
import { LengthChoice } from "../LengthChoice.tsx";
import type { ConceptView, PromptChoice } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { PromptChoiceControl, PromptEditorDialog, startFor, usePromptChoice } from "../PromptChoice.tsx";
import type { BuildAgain, RowTools } from "./rowTools.ts";
import { FOCUS_PLACEHOLDER } from "./UpNext.tsx";

type SameAs = RowTools["sameAs"];
type BreakDown = RowTools["breakDown"];

/** Under a concept's row: saying it is the same concept as one in another goal (D93). */
export function LinkingPanel({ c, linking, sameAs }: { c: ConceptView; linking: NonNullable<SameAs["linking"]>; sameAs: SameAs }) {
  const { setLinking, link } = sameAs;
  return (
    <div className="break-down">
      <p className="muted">
        If <strong>{c.title}</strong> is the same concept as one in another goal, study it once: it is studied there, and counts here when it is
        proficient there. What you've done on it here (graded answers, flashcards) goes with it. No model is called.
      </p>
      {linking.candidates === null ? (
        <p className="hint" role="status">Looking at your other goals…</p>
      ) : linking.candidates.length === 0 ? (
        !linking.error && <p className="hint">Your other goals have no concepts to pick from yet.</p>
      ) : (
        <label className="field">
          <span>Which concept is it?</span>
          <select value={linking.choice} onChange={(e) => setLinking({ ...linking, choice: e.target.value })}>
            <option value="" disabled>Choose a concept…</option>
            {linking.candidates.map((g) => (
              <optgroup key={g.goal.slug} label={g.goal.statement.length > 70 ? `${g.goal.statement.slice(0, 69)}…` : g.goal.statement}>
                {g.concepts.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title} · {o.status === "mastered" || o.status === "proficient" ? o.status : o.estimate === null ? "not started" : `${Math.round(o.estimate * 100)}%`}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      {linking.error && <p className="error-text" role="alert">{linking.error}</p>}
      <div className="actions">
        <button type="button" className="btn secondary small" disabled={linking.busy || !linking.choice} onClick={() => void link()}>
          {linking.busy ? "Linking…" : "It's the same concept"}
        </button>
        <button type="button" className="btn ghost small" disabled={linking.busy} onClick={() => setLinking(null)}>Cancel</button>
      </div>
    </div>
  );
}

interface BreakDownProps {
  c: ConceptView;
  breaking: NonNullable<BreakDown["breaking"]>;
  breakDown: BreakDown;
  asOneConcept: RowTools["asOneConcept"];
}

/** Under a concept's row: giving it its own roadmap, with what the learner says it should cover. */
export function BreakDownPanel({ c, breaking, breakDown: { setBreaking, breakDown }, asOneConcept }: BreakDownProps) {
  return (
    <div className="break-down">
      <p className="muted">
        <strong>{c.title}</strong> gets its own roadmap: its own concepts, lessons and checkpoints, planned when you open it. It counts
        here once that roadmap is done. Nothing else on this roadmap changes.
      </p>
      <label className="field">
        <span>What should it cover? <em>optional: your planner reads this</em></span>
        <textarea
          rows={2}
          value={breaking.context}
          maxLength={1000}
          placeholder="e.g. I know single-variable calculus; I need multivariable optimization and Taylor expansions for finance"
          // Opened from the row's menu: the keyboard goes where the next thing to do is.
          autoFocus
          onChange={(e) => setBreaking({ ...breaking, context: e.target.value })}
        />
      </label>
      {breaking.error && <p className="error-text" role="alert">{breaking.error}</p>}
      <div className="actions">
        <button type="button" className="btn secondary small" disabled={breaking.busy} onClick={() => void breakDown()}>
          {breaking.busy ? "Creating…" : "Give it its own roadmap"}
        </button>
        <button type="button" className="btn ghost small" disabled={breaking.busy} onClick={() => setBreaking(null)}>Cancel</button>
        <span className="hint">Free to create; planning it shows its estimate on the next page.</span>
        {c.big && (
          <button type="button" className="link" disabled={breaking.busy} onClick={() => void asOneConcept(c.id).then((ok) => ok && setBreaking(null))}>
            Study it as one concept instead
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Under a concept's row: "Build it again" (QL1), with what the new lesson should focus on (QF1), and the writer's
 * prompt (PX3): fresh (as before), the same as last time, or edited. Left empty, the lesson is built with no focus.
 */
export function BuildAgainPanel({ c, again, rows }: { c: ConceptView; again: BuildAgain; rows: RowTools }) {
  const { setAgain } = rows.buildAgain;
  const prompts = usePromptChoice({ kind: "lesson", goal: rows.goal.slug, conceptId: c.id });
  const close = () => setAgain(null);
  // Closed once the queue has it; refused, it stays open with what was typed and why.
  const build = async () => {
    setAgain({ ...again, busy: true, error: null });
    // (The length picked is kept only now: cancelled, nothing of the concept changed.)
    const pickedLength = prompts.how === "fresh" ? again.length : undefined;
    const refused = pickedLength === undefined ? null : await api.setLessonLength(c.id, pickedLength).then(() => null, (e: Error) => e.message);
    const error = refused ?? (await rows.lessons.rebuild(c, again.focus.trim() || null, prompts.choice));
    if (pickedLength !== undefined && !refused) rows.onChanged();
    if (error) setAgain({ ...again, busy: false, error });
    else close();
  };
  // An edited prompt: the focus box doesn't apply (the edit says what it is to be).
  const buildEdited = async (choice: PromptChoice) => {
    const error = await rows.lessons.rebuild(c, null, choice);
    if (!error) close();
    return error;
  };

  let whatHappens = "gets a new lesson in place of this one, built first: this one stays until you start the new one, then it is thrown away (what you answered stays counted).";
  if (again.replacedAtOnce) whatHappens = "gets a new lesson in place of this one, built first.";
  return (
    <div
      className="break-down"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <p className="muted">
        <strong>{c.title}</strong> {whatHappens}
      </p>
      <label className="field">
        <span>What should it focus on? <em>optional</em></span>
        <textarea
          rows={2}
          value={again.focus}
          maxLength={1000}
          placeholder={FOCUS_PLACEHOLDER}
          // Opened from the row's menu: the keyboard goes where the next thing to do is.
          autoFocus
          onChange={(e) => setAgain({ ...again, focus: e.target.value })}
        />
      </label>
      {/* (The same prompt as last time asks for the length it asked for then.) */}
      {c.autoLength && prompts.how === "fresh" && <LengthChoice conceptId={c.id} chosen={c.lessonLength ?? null} auto={c.autoLength} disabled={again.busy ?? false} onPick={(length) => setAgain({ ...again, length })} />}
      <PromptChoiceControl how={prompts.how} onPick={prompts.pick} same={prompts.same} what="lesson" learnerName={prompts.learnerName} />
      {prompts.editing && (
        <PromptEditorDialog
          target={{ kind: "lesson", goal: rows.goal.slug, conceptId: c.id }}
          about={`a new lesson for "${c.title}"`}
          start={startFor(prompts.same)}
          same={prompts.same}
          onBuild={buildEdited}
          onClose={() => prompts.setEditing(false)}
        />
      )}
      {again.error && <p className="error-text" role="alert">{again.error}</p>}
      <div className="actions">
        <button type="button" className="btn secondary small" disabled={again.busy} onClick={() => void build()}>Build it again</button>
        <ActionCost estimate={rows.estimate?.session} per="a lesson" />
        <button type="button" className="btn ghost small" disabled={again.busy} onClick={close}>Cancel</button>
      </div>
    </div>
  );
}
