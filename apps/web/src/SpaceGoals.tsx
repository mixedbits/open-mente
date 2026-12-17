import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { PromptChoice, PromptTarget, RecommendedGoal, SpaceGoals as SpaceGoalsView } from "./api.ts";
import { CostHint } from "./CostEstimate.tsx";
import { MadeLine } from "./HowMade.tsx";
import { EditAgainActions, PromptChoiceControl, PromptEditorDialog, startFor, usePromptChoice, type KeptEdit } from "./PromptChoice.tsx";

/**
 * A research space's Goals tab (RN3b, §13e): goals recommended for understanding the document at
 * the level you chose, when you ask for them (the button says what it costs); what the tutor
 * suggested in conversation; and the goals you started from here, with how far each has got.
 * Starting a goal calls no model: it is added to your goals, with the sections it names as its
 * document, and nothing is spent until you build its roadmap there. Reading never needs a goal.
 */
export function SpaceGoals({
  slug,
  version,
  onGoalStarted,
  onOpenGoal,
  onSection,
}: {
  slug: string;
  /** Changes when a goal was started or suggested elsewhere on the page: read again. */
  version: number;
  onGoalStarted: () => void;
  onOpenGoal: (slug: string) => void;
  /** Show a place in one of the space's documents. */
  onSection: (sourceId: number, block: number) => void;
}) {
  const [view, setView] = useState<SpaceGoalsView | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // **Recommend again** with the prompt chosen (PX4), once some were recommended.
  const promptTarget: PromptTarget | null = view?.recommended ? { kind: "space_goals", goal: slug } : null;
  const choice = usePromptChoice(promptTarget, view?.recommended?.createdAt);
  // The edit the latest goals were asked for with, while they couldn't be recommended: for Edit again.
  const [failedEdit, setFailedEdit] = useState<KeptEdit | null>(null);
  useEffect(() => {
    let live = true;
    api.getSpaceGoals(slug).then((v) => live && setView(v)).catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug, version]);

  /** `prompt` (PX4): the prompt chosen for Recommend again; `kept`: an edit, for Edit again if it fails. */
  async function recommend(prompt?: PromptChoice, kept?: KeptEdit) {
    if (asking) return;
    setAsking(true);
    setError(null);
    setFailedEdit(null);
    try {
      setView(await api.recommendSpaceGoals(slug, prompt));
    } catch (e) {
      setError((e as Error).message);
      if (prompt?.how === "edited" && kept) setFailedEdit(kept);
    } finally {
      setAsking(false);
    }
  }
  /** From the editor or Edit again: asked here, so the editor closes and the button shows how it goes. */
  const recommendWith = (prompt: PromptChoice, kept?: KeptEdit) => {
    void recommend(prompt, kept);
    return Promise.resolve(null);
  };
  async function start(g: { title: string; why: string; sections?: string[] }) {
    if (busy) return;
    setBusy(g.title);
    setError(null);
    try {
      const r = await api.startSuggestedGoal(slug, g);
      setView((v) => (v ? { ...v, started: r.started } : v));
      onGoalStarted();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!view) return <p className="muted thinking">{error ?? "Loading…"}</p>;
  const rec = view.recommended;
  // A section no longer in the space (its document was removed) is named, without a link.
  const place = (label: string) => view.sections.find((x) => x.label === label);
  const has = (title: string) => view.started.find((s) => s.title.toLowerCase() === title.toLowerCase());
  const row = (g: { title: string; why: string; sections?: string[]; hours?: number | null }) => {
    const started = has(g.title);
    return (
      <li key={g.title}>
        <span>
          <strong>{g.title}</strong>
          {g.why && <span className="hint">{g.why}</span>}
          {(g.sections?.length || g.hours) && (
            <span className="hint goal-from">
              {g.sections?.map((s, i) => (
                <span key={s}>
                  {i > 0 ? ", " : "From "}
                  {place(s) ? <button type="button" className="link" onClick={() => onSection(place(s)!.sourceId, place(s)!.block)}>{s}</button> : s}
                </span>
              ))}
              {g.hours ? `${g.sections?.length ? " · " : ""}about ${g.hours} hour${g.hours === 1 ? "" : "s"}` : ""}
            </span>
          )}
        </span>
        {started ? (
          <button type="button" className="btn ghost small" onClick={() => onOpenGoal(started.slug)}>Open goal</button>
        ) : (
          <button type="button" className="btn small" disabled={busy !== null} onClick={() => void start(g)}>{busy === g.title ? "Starting…" : "Start goal"}</button>
        )}
      </li>
    );
  };
  const group = (label: string, goals: RecommendedGoal[]) =>
    goals.length > 0 && (
      <>
        <h3 className="goals-group">{label}</h3>
        <ul className="tutor-goals" aria-label={label}>{goals.map(row)}</ul>
      </>
    );
  // Goals the tutor suggested in conversation that aren't among the recommended ones.
  const recommendedTitles = new Set([...(rec?.background ?? []), ...(rec?.ideas ?? [])].map((g) => g.title.toLowerCase()));
  const suggested = view.suggested.filter((g) => !recommendedTitles.has(g.title.toLowerCase()));
  const stale = !!rec && rec.depth !== view.depth;

  return (
    <div className="space-goals">
      <p className="hint">
        Goals for understanding this document at your level. Reading never needs one. Starting a goal is free: it's added to your goals with its sections as its document, and nothing is spent until you build its roadmap there.
      </p>
      {view.started.length > 0 && (
        <>
          <h3 className="goals-group">Started from this space</h3>
          <ul className="tutor-goals" aria-label="Goals started from this space">
            {view.started.map((g) => (
              <li key={g.slug}>
                <span>
                  <strong>{g.title}</strong>
                  <span className="hint">{g.total > 0 ? `${g.mastered} of ${g.total} concepts proficient or mastered` : "Its roadmap isn't built yet"}</span>
                </span>
                <button type="button" className="btn ghost small" onClick={() => onOpenGoal(g.slug)}>Open goal</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {rec && rec.background.length + rec.ideas.length === 0 && <p className="muted">Nothing to recommend for this document at this level.</p>}
      {/* How they were made (PX2): read again when they are recommended again. */}
      {rec && <MadeLine key={rec.createdAt} target={{ kind: "space_goals", id: slug, what: "goals" }} />}
      {rec && group("Background this document assumes", rec.background)}
      {rec && group("Ideas in this document", rec.ideas)}
      {suggested.length > 0 && (
        <>
          <h3 className="goals-group">Suggested by your tutor</h3>
          <ul className="tutor-goals" aria-label="Goals your tutor suggested">{suggested.map(row)}</ul>
        </>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      {failedEdit && promptTarget && <EditAgainActions target={promptTarget} about="the goals for this document" kept={failedEdit} cost={view.ask?.estimate} onRun={recommendWith} />}
      {rec && view.ask && <PromptChoiceControl how={choice.how} onPick={choice.pick} same={choice.same} what="goals" learnerName={choice.learnerName} noEdit={choice.noEdit} />}
      <div className="tutor-ask-row">
        <button type="button" className={`btn ${rec ? "secondary" : ""} small`} disabled={asking || !view.ask} onClick={() => void recommend(choice.choice)}>
          {asking ? "Reading the document's sections…" : rec ? "Recommend again" : "Recommend goals"}
        </button>
        {view.ask?.estimate && <CostHint estimate={view.ask.estimate} />}
      </div>
      {choice.editing && promptTarget && (
        <PromptEditorDialog target={promptTarget} about="the goals for this document" start={startFor(choice.same)} same={choice.same} onBuild={recommendWith} onClose={() => choice.setEditing(false)} />
      )}
      {stale && <p className="hint">These were recommended for another level than the one chosen now.</p>}
      {view.ask ? (
        <p className="hint">
          {view.ask.local ? `${view.ask.model} reads the document's section names and their opening lines on this computer.` : `The document's section names and their opening lines are sent to ${view.ask.model}.`}
        </p>
      ) : (
        <p className="hint">Connect a model in Settings to have goals recommended.</p>
      )}
    </div>
  );
}
