import { Fragment, useEffect, useRef, useState } from "react";
import { PhoneAnswers } from "./PhoneLink.tsx";
import * as api from "./api.ts";
import type { PracticeProgress, PracticeState, PromptChoice, PromptTarget } from "./api.ts";
import { EstimateNote } from "./FeatureUsage.tsx";
import { MadeLine } from "./HowMade.tsx";
import { InlineText } from "./MathText.tsx";
import { usePracticeTutor } from "./PracticeTutor.tsx";
import { EditAgainActions, PromptMenu, type KeptEdit } from "./PromptChoice.tsx";
import { label } from "./practice/ArtImage.tsx";
import { ItemCard } from "./practice/ItemCard.tsx";
import { ScoreWorkingPanel } from "./practice/ScoreWorking.tsx";
import { Mistakes } from "./practice/Mistakes.tsx";
import { ConceptHistoryChart } from "./practice/ConceptHistory.tsx";
import { pageNextStep } from "./goalHome/nextStep.ts";
import { ObjectiveResults, objectiveResults, objectivesHeadline } from "./session/objectiveResults.tsx";
import { batchStartingAt } from "./batches.ts";
import { withToken } from "./api/token.ts";

export { ItemCard };

/** Your own images (lecture slides, museum photos) for visual-art practice. */
function ArtUploads({ slug }: { slug: string }) {
  const [works, setWorks] = useState<api.UploadedArtwork[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [year, setYear] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.listArt(slug).then(setWorks).catch(() => setWorks([]));
  }, [slug]);

  async function add() {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return setError("Use a JPEG, PNG or WebP image (on an iPhone, export HEIC photos as JPEG).");
    if (file.size > 15 * 1024 * 1024) return setError("That image is over 15 MB. Export a smaller copy.");
    setBusy(true);
    setError(null);
    try {
      const a = await api.uploadArt(slug, file, { title: title.trim(), ...(artist.trim() ? { artist: artist.trim() } : {}), year: year.trim() ? Number(year) : null });
      setWorks((w) => [a, ...w.filter((x) => x.id !== a.id)]);
      setFile(null);
      setTitle("");
      setArtist("");
      setYear("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="panel art-uploads">
      <summary>Your own images {works.length ? `(${works.length})` : ""}</summary>
      <p className="hint">
        Add slides from your course or photos from a museum visit. Practice mixes them with public-domain works from the Art Institute of Chicago and the Met. What
        you enter is what answers are checked against, so be accurate.
      </p>
      {works.length > 0 && (
        <ul className="art-thumbs">
          {works.map((w) => (
            <li key={w.id}><img src={withToken(w.image)} alt={label(w)} /><span>{label(w)}</span></li>
          ))}
        </ul>
      )}
      <div className="upload-row">
        <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Image file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <input value={title} maxLength={300} placeholder="Title" aria-label="Title" onChange={(e) => setTitle(e.target.value)} />
        <input value={artist} maxLength={200} placeholder="Artist (if known)" aria-label="Artist" onChange={(e) => setArtist(e.target.value)} />
        <input value={year} inputMode="numeric" maxLength={5} placeholder="Year" aria-label="Year" onChange={(e) => setYear(e.target.value.replace(/[^\d-]/g, ""))} />
        <button type="button" className="btn secondary small" disabled={busy || !file || !title.trim()} onClick={() => void add()}>{busy ? "Adding…" : "Add image"}</button>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </details>
  );
}

function progressText(p: PracticeProgress | null): string {
  if (!p) return "Starting…";
  if (p.stage === "generating") return p.round === 1 ? "Writing problems…" : "Writing a few more…";
  if (p.stage === "verifying") return `Checking each answer (${p.checked} of ${p.total})…`;
  return "Dropped a problem that failed its check…";
}

/** Practice a concept: generate verified problems, answer them, see worked solutions. */
export function Practice({ conceptId, onBack, onOpenGoal }: { conceptId: string; onBack: () => void; onOpenGoal: (slug: string) => void }) {
  const [state, setState] = useState<PracticeState | null>(null);
  const [progress, setProgress] = useState<PracticeProgress | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState(2);
  // The edit the latest problems were asked for with, while they couldn't be made (PX4): for Edit again.
  const [failedEdit, setFailedEdit] = useState<KeptEdit | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    api.getPractice(conceptId).then(setState).catch((e: Error) => setError(e.message));
    return () => abortRef.current?.abort();
  }, [conceptId]);

  /** Five problems, written with the prompt chosen (PX4; none: a fresh one). `kept`: an edit, for Edit again if they can't be made. */
  async function generate(prompt?: PromptChoice, kept?: KeptEdit) {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setGenerating(true);
    setError(null);
    setFailedEdit(null);
    setProgress(null);
    const failed = (message: string) => {
      setError(message);
      if (prompt?.how === "edited" && kept) setFailedEdit(kept);
    };
    try {
      await api.generatePractice(conceptId, { count: 5, difficulty, ...(prompt ? { prompt } : {}) }, (e) => {
        if (e.type === "progress") setProgress(e.progress);
        else if (e.type === "done") setState((s) => (s ? { ...s, items: [...s.items, ...e.items] } : s));
        else failed(e.message);
      }, ctrl.signal);
    } catch (e) {
      if ((e as Error).name !== "AbortError") failed((e as Error).message);
    } finally {
      setGenerating(false);
    }
  }
  /** From the prompt's ⌄ or Edit again: started here, so the editor closes and the page shows how it goes. */
  const generateWith = (prompt: PromptChoice, kept?: KeptEdit) => {
    void generate(prompt, kept);
    return Promise.resolve(null);
  };

  // The tutor beside the problems (PT2): a problem's Ask the tutor opens it with the problem quoted.
  const tutor = usePracticeTutor({ slug: state?.goal.slug ?? "", conceptId, concept: state?.concept.title ?? null, formulas: ["math", "science"].includes(state?.concept.pack ?? ""), onOpenGoal });
  if (!state) return <section className="page">{error ? <p className="alert error">{error}</p> : <p className="muted thinking">Loading</p>}</section>;
  const { concept } = state;
  const nextStep = pageNextStep(state.nextStep);
  // Which objectives the latest lesson's check showed (GI3).
  const lastCheck = state.lastCheck;
  const byObjective = lastCheck ? objectiveResults(lastCheck.objectives, lastCheck.questions, lastCheck.checks) : [];
  const answered = state.items.filter((i) => i.firstScore !== null);
  const score = answered.length ? Math.round((answered.reduce((s, i) => s + (i.firstScore ?? 0), 0) / answered.length) * 100) : null;
  const promptTarget: PromptTarget = { kind: "practice", goal: state.goal.slug, conceptId, difficulty };
  const about = `5 more problems on "${concept.title}"`;

  return (
    // Answer on my phone (PH7): these problems, from a phone; one graded there is read again here.
    <PhoneAnswers
      onTutorAsked={tutor.fromPhone}
      target={state.supported && state.items.length > 0 ? `/api/concepts/${conceptId}/practice` : null}
      onGraded={() => void api.getPractice(conceptId).then(setState).catch(() => {})}
    >
    {(phoneButton) => (
    <section className={`page workspace ${tutor.open ? "with-tutor" : ""}`}>
      {tutor.node}
      <div className="page-head">
        <div className="head-row">
          <button type="button" className="btn ghost small" onClick={onBack}>← {state.goal.statement}</button>
          {score !== null && <span className="badge soft">{answered.length} answered · {score}% first-try</span>}
        </div>
        <h1>{concept.title}</h1>
        <p className="lede"><InlineText text={concept.masteryCriteria} /></p>
        {/* What is left to its next level (GI2). */}
        {nextStep && <p className="next-step">{nextStep}</p>}
        <ObjectiveResults results={byObjective} title={`${objectivesHeadline(byObjective)} in your last lesson's check`} />
        {/* Its history (GI5): the score over time and the moments its level changed; the recent scores as before without it. */}
        {state.history && state.history.points.length >= 2 ? (
          <ConceptHistoryChart history={state.history} />
        ) : (
          state.trend && state.trend.length >= 2 && (
            <div className="trend" aria-label="Recent scores, oldest first">
              <span className="hint">Recent scores</span>
              <span className="trend-bars" aria-hidden="true">
                {state.trend.map((t, i) => <span key={i} style={{ height: `${Math.max(8, t.score * 100)}%` }} title={`${Math.round(t.score * 100)}%`} />)}
              </span>
              <span className="hint">{state.trend.map((t) => `${Math.round(t.score * 100)}%`).slice(-4).join(" → ")}</span>
            </div>
          )
        )}
        {state.working && <ScoreWorkingPanel working={state.working} />}
        {/* Its open mix-ups and recent slips, apart, with what to do about each (GI4). */}
        <Mistakes mixUps={concept.openMisconceptions ?? []} slips={state.slips ?? []} />
        {phoneButton && <div className="step-tools">{phoneButton}</div>}
      </div>

      {!state.supported ? (
        <div className="panel"><p className="muted">Practice for this kind of concept is coming soon. Math, science, programming, history, writing, visual-art and skill concepts have it now.</p></div>
      ) : (
        <>
          {concept.pack === "visual-art" && <ArtUploads slug={state.goal.slug} />}
          {state.items.map((item, i) => {
            // How each batch was made (PX2): one line above its first problem.
            const batch = batchStartingAt(state.items, i);
            return (
              <Fragment key={item.id}>
                {batch !== null && <MadeLine target={{ kind: "practice", id: batch, what: "problems" }} />}
                <ItemCard item={item} n={i + 1} onUpdate={(u) => setState((s) => (s ? { ...s, items: s.items.map((x) => (x.id === u.id ? u : x)) } : s))} onAsk={tutor.askAbout} band={state.band ?? null} />
              </Fragment>
            );
          })}

          <div className="panel next">
            {generating ? (
              <div aria-live="polite">
                <h2>Making problems</h2>
                <p className="muted thinking">{progressText(progress)}</p>
                <p className="hint">Every answer is checked before you see it.</p>
              </div>
            ) : (
              <div>
                <h2>{state.items.length ? "More practice" : "Start practicing"}</h2>
                <p className="muted">Five new problems. Every answer is checked before you see it, and your first try on each counts toward mastery.</p>
                <div className="pills" role="radiogroup" aria-label="Difficulty" style={{ marginTop: 10 }}>
                  {[1, 2, 3].map((d) => (
                    <label key={d} className={`pill ${difficulty === d ? "selected" : ""}`}>
                      <input type="radio" name="difficulty" checked={difficulty === d} onChange={() => setDifficulty(d)} />
                      {["Routine", "Standard", "Challenging"][d - 1]}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {generating ? (
              <button type="button" className="btn ghost" onClick={() => abortRef.current?.abort()}>Cancel</button>
            ) : (
              <div className="cta">
                <button type="button" className="btn" onClick={() => void generate()}>{state.items.length ? "5 more problems" : "Make 5 problems"}</button>
                {/* The prompt chosen (PX4): a plain click writes them fresh; the ⌄ has the same prompt as last time, or an edit. */}
                <PromptMenu target={promptTarget} version={state.items.length} what="problems" about={about} label="Prompt for the problems" onRun={generateWith} />
                <EstimateNote estimate={state.estimate} />
              </div>
            )}
          </div>
          {error && <p className="alert error" role="alert">{error}</p>}
          {failedEdit && !generating && <EditAgainActions target={promptTarget} about={about} kept={failedEdit} cost={state.estimate} onRun={generateWith} />}
        </>
      )}
    </section>
    )}
    </PhoneAnswers>
  );
}
