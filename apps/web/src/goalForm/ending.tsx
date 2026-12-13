import type { GoalFormActions } from "./actions.ts";
import type { GoalFormState } from "./state.ts";

/** Said instead of the form when the goal was made but its document wasn't kept whole. */
export function documentProblem(form: GoalFormState) {
  const { onCreated } = form;
  const docProblem = form.docProblem!;
  return (
    <section className="page">
      <div className="panel">
        <h2>About your document</h2>
        <p role="alert">{docProblem.message}</p>
        <div className="actions">
          <button type="button" className="btn" onClick={() => onCreated(docProblem.goal)}>Go to your goal</button>
        </div>
      </div>
    </section>
  );
}

/** Said above Save when saving sends the roadmap back to a draft. */
export function rebuildNotice() {
  return (
    <p className="alert muted-alert" role="status">
      Your roadmap was planned for the goal as it was. Saving sends it back to a draft so you can build one for the new goal. Lessons and
      practice already prepared for it are removed (what they cost stays on the Usage page).
    </p>
  );
}

function saveLabel({ busy, reading, rescoped, editing }: GoalFormState): string {
  if (busy) return reading ?? "Saving…";
  if (rescoped) return "Save and rebuild roadmap";
  if (editing) return "Save changes";
  return "Create goal";
}

/** Save and Cancel. */
export function saveActions(form: GoalFormState) {
  const { busy, statement, onCancel } = form;
  return (
    <div className="actions">
      <button type="submit" className="btn" disabled={busy || !statement.trim()}>
        {saveLabel(form)}
      </button>
      {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>}
    </div>
  );
}

/** "Delete goal": asked for, then confirmed. */
export function deleteSection(form: GoalFormState, { remove }: GoalFormActions) {
  const { busy, confirmDelete, setConfirmDelete } = form;
  const editing = form.editing!;
  return (
    <div className="section danger-zone">
      <h2>Delete goal</h2>
      {!confirmDelete ? (
        <div className="actions">
          <button type="button" className="btn danger secondary" onClick={() => setConfirmDelete(true)}>Delete this goal…</button>
          <span className="hint">Its roadmap, progress and reviews are removed, along with any topics broken down into their own roadmaps. Its files move to OpenMente's trash folder.</span>
        </div>
      ) : (
        <div className="panel confirm" role="alertdialog" aria-label="Confirm delete">
          <p>
            Delete <strong>{editing.statement}</strong>? Progress, reviews and the roadmap can't be restored in the app. The goal's files
            will be kept in <code>~/.openmente/trash</code>.
          </p>
          <div className="actions">
            <button type="button" className="btn danger" disabled={busy} onClick={() => void remove()}>
              {busy ? "Deleting…" : "Delete goal"}
            </button>
            <button type="button" className="btn ghost" onClick={() => setConfirmDelete(false)}>Keep it</button>
          </div>
        </div>
      )}
    </div>
  );
}
