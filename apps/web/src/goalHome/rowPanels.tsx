import type { ConceptView } from "../api.ts";
import { BuildLessonForm } from "../BuildLessonForm.tsx";
import type { BuildAgain, RowTools } from "./rowTools.ts";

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
  openLinking: SameAs["openLinking"];
  asOneConcept: RowTools["asOneConcept"];
}

/** Under a concept's row: giving it its own roadmap, with what the learner says it should cover; or on to linking it (RM1). */
export function BreakDownPanel({ c, breaking, breakDown: { setBreaking, breakDown }, openLinking, asOneConcept }: BreakDownProps) {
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
        {!c.big && (
          <button type="button" className="link" disabled={breaking.busy} onClick={() => (setBreaking(null), void openLinking(c.id))}>
            Same as a concept in another goal…
          </button>
        )}
        {c.big && (
          <button type="button" className="link" disabled={breaking.busy} onClick={() => void asOneConcept(c.id).then((ok) => ok && setBreaking(null))}>
            Study it as one concept instead
          </button>
        )}
      </div>
    </div>
  );
}

/** What the panel says will happen, after the concept's name. */
function buildWords(again: BuildAgain): string {
  if (again.kind === "new") return "gets its lesson, built first, ahead of anything waiting. Start it when it's ready.";
  if (again.kind === "refresher") return "gets a new lesson that goes back over it, built first, ahead of anything waiting.";
  if (again.replacedAtOnce) return "gets a new lesson in place of this one, built first.";
  return "gets a new lesson in place of this one, built first: this one stays until you start the new one, then it is thrown away (what you answered stays counted).";
}

/** Under a concept's row: a lesson asked for with options (RM1). */
export function BuildPanel({ c, again, rows }: { c: ConceptView; again: BuildAgain; rows: RowTools }) {
  const close = () => rows.buildAgain.setAgain(null);
  const rebuild = again.kind === "again";
  return (
    <div
      className="break-down"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <p className="muted">
        <strong>{c.title}</strong> {buildWords(again)}
      </p>
      <BuildLessonForm
        goal={rows.goal.slug}
        concept={c}
        rebuild={rebuild}
        estimate={rows.estimate?.session}
        onBuild={(focus, prompt) => (rebuild ? rows.lessons.rebuild(c, focus, prompt) : rows.lessons.queueFirst(c, focus))}
        onLengthKept={rows.onChanged}
        onClose={close}
      />
    </div>
  );
}
