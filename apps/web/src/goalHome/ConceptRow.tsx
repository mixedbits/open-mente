import { atLeastProficient, type ConceptView } from "../api.ts";
import { Reviews } from "../Reviews.tsx";
import { conceptLabel, conceptProgress, MASTERED_AT } from "./conceptText.ts";
import { rowMistakes, rowMistakesTitle } from "./mistakes.ts";
import { RowActions } from "./rowActions.tsx";
import { BreakDownPanel, BuildPanel, LinkingPanel } from "./rowPanels.tsx";
import type { RowTools } from "./rowTools.ts";

/** What has been done on the concept so far, under its title. */
function ConceptProgress({ c }: { c: ConceptView }) {
  const p = conceptProgress(c);
  if (!p) return null;
  return (
    <span className="concept-progress">
      {p.percent !== null && <span className="mini-bar mastery" role="img" aria-label={`${p.percent}% of the way; ${MASTERED_AT}% for proficient`}><span style={{ width: `${Math.min(100, p.percent)}%` }} /></span>}
      <span>{p.text}</span>
    </span>
  );
}

/** Its open mix-ups and recent slips, under its progress (GI4); what to do about each on hover. */
function ConceptMistakes({ c }: { c: ConceptView }) {
  // Studied in another goal (D93): its mistakes are recorded there.
  if (c.sameAs) return null;
  const text = rowMistakes(c.openMisconceptions, c.slips);
  if (!text) return null;
  return <span className="concept-mistakes" title={rowMistakesTitle(c.openMisconceptions, c.slips)}>{text}</span>;
}

/** The concept's label at the end of its row. */
function ConceptBadge({ c, rows }: { c: ConceptView; rows: RowTools }) {
  const { next, byId, goal } = rows;
  const l = conceptLabel(c, next, byId, goal.mode);
  // "Up next" is above the title, away from the row's button.
  if (!l || l.label === "Up next") return null;
  return <span className={`badge ${l.badge} concept-label`} {...(l.title ? { title: l.title } : {})}>{l.label}</span>;
}

/** A concept's row on the roadmap: its title and progress, its actions, and what opens under it. */
export function ConceptRow({ c, index, rows }: { c: ConceptView; index: number | undefined; rows: RowTools }) {
  const { goal, next, byId, reviewing, setReviewing, onOpenGoal, onChanged, focusConceptId } = rows;
  const { breaking, setBreaking } = rows.breakDown;
  const { linking, rowError } = rows.sameAs;
  const { again } = rows.buildAgain;
  const { queueError, dueByConcept } = rows.lessons;
  return (
    <li id={`concept-${c.id}`} className={`${c.status} goal-row${focusConceptId === c.id ? " calendar-focus" : ""}`}>
      <span className="idx">{index}</span>
      <span className="title">
        {c.id === next?.id && conceptLabel(c, next, byId, goal.mode)?.label === "Up next" && <span className="concept-label up-next">Up next</span>}
        {c.title}
        <ConceptProgress c={c} />
        <ConceptMistakes c={c} />
      </span>
      <span className="row-end">
        <ConceptBadge c={c} rows={rows} />
        {c.subgoal && (
          <button type="button" className="btn secondary small" {...(c.subgoal.shared ? { title: `Covered by your goal "${c.subgoal.statement}"` } : {})} onClick={() => onOpenGoal(c.subgoal!.slug)}>{atLeastProficient(c.status) ? "Review" : c.subgoal.shared ? "Open that goal" : "Open roadmap"}</button>
        )}
        {c.sameAs && (
          <button type="button" className="btn secondary small" title={`"${c.sameAs.title}" in "${c.sameAs.goalStatement}"`} onClick={() => onOpenGoal(c.sameAs!.goalSlug)}>{atLeastProficient(c.status) ? "Review" : "Open that goal"}</button>
        )}
        {/* A big topic's roadmap is its next step, so that stays on the row; breaking an ordinary concept down is in the menu at the end. */}
        {!c.subgoal && c.big && !atLeastProficient(c.status) && (
          <button type="button" className="btn secondary small" title="Plan this topic's own roadmap" onClick={() => setBreaking(breaking?.id === c.id ? null : { id: c.id, context: "", busy: false, error: null })}>
            Plan this topic
          </button>
        )}
        <RowActions c={c} rows={rows} />
      </span>
      {rowError?.id === c.id && <p className="error-text break-down" role="alert">{rowError.message}</p>}
      {queueError?.id === c.id && <p className="error-text break-down" role="alert">{queueError.message}</p>}
      {reviewing === c.id && (
        <div className="break-down row-reviews">
          <Reviews
            slug={goal.slug}
            cards={dueByConcept.get(c.id) ?? []}
            doneTitle="Reviews done"
            onDone={() => {
              setReviewing(null);
              onChanged();
            }}
          />
        </div>
      )}
      {linking?.id === c.id && <LinkingPanel c={c} linking={linking} sameAs={rows.sameAs} />}
      {breaking?.id === c.id && <BreakDownPanel c={c} breaking={breaking} breakDown={rows.breakDown} openLinking={rows.sameAs.openLinking} asOneConcept={rows.asOneConcept} />}
      {again?.id === c.id && <BuildPanel c={c} again={again} rows={rows} />}
    </li>
  );
}
