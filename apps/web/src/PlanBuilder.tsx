import { useEffect, useState, type ReactNode } from "react";
import { ConfirmButton } from "./Confirm.tsx";
import * as api from "./api.ts";
import { CostHint, RoadmapCost, useGoalEstimate } from "./CostEstimate.tsx";
import { ActionCost, useActionEstimates } from "./CostEstimate.tsx";
import { ModelChoice } from "./ModelChoice.tsx";
import { FileTextButton } from "./FileTextButton.tsx";
import { ChosenPdfOptions, chosenPdfCost, KeptPdfOptions, useChosenPdfChoice } from "./PdfOptions.tsx";
import { isScan, keepShownPick, keepWithGoal, pdfProblem, shownPick, type ChosenPdf } from "./pdfChoice.ts";
import { useQueue } from "./queueContext.ts";
import { BeingMadePanel, CouldntBeMadePanel } from "./BeingMadePanel.tsx";
import { QueueProgress } from "./QueueProgress.tsx";
import { draftIsOf, itemProgress, openingText, planBuildStatus, planItem, queueTitle, waitHint } from "./queueItems.ts";
import type { Estimate, Goal, GoalSummary, PlanProgress, PlanView, PromptChoice, TimeFit } from "./api.ts";
import { InlineText } from "./MathText.tsx";
import { MadeLine } from "./HowMade.tsx";
import { PromptChoiceControl, PromptEditorDialog, startFor, usePromptChoice } from "./PromptChoice.tsx";

const PACK_LABEL: Record<string, string> = {
  math: "Math",
  science: "Science",
  programming: "Programming",
  history: "History",
  writing: "Writing",
  "visual-art": "Visual art",
  general: "General",
};

const formatDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });

export { planStageText, progressText } from "./planProgress.ts";

/** Matches the gateway's PRACTICE_OVERHEAD: study hours × 1.25 = total hours. */
const PRACTICE_OVERHEAD = 1.25;

export interface FitActionsProps {
  goal: Goal;
  /** Apply a goal settings change (hours, deadline). */
  onApply: (patch: Partial<Pick<Goal, "weeklyHours" | "deadline">>) => Promise<void>;
  /** Regenerate the draft with this instruction (drafts only). */
  onNarrow?: (feedback: string) => void;
  /** What building the draft again costs. */
  narrowCost?: Estimate | undefined;
  onEditStudyTimes: () => void;
}

/** A plan's time fit in a line. */
export const fitHeadline = (tf: TimeFit): string =>
  ({
    no_deadline: `About ${tf.weeks} weeks at ${tf.weeklyHours} h/week: done around ${formatDate(tf.projectedFinish)}`,
    on_track: `Fits before ${formatDate(tf.deadline!)}`,
    tight: `Tight for ${formatDate(tf.deadline!)}`,
    infeasible: `Doesn't fit before ${formatDate(tf.deadline!)}`,
  })[tf.fit];

/** Plain-language verdict on whether the roadmap fits, with one-click fixes. */
export function FitBanner({ tf, approved = false, actions, bare = false }: { tf: TimeFit; approved?: boolean; actions?: FitActionsProps; /** Under a line that already says the headline (the goal page's plan facts): the detail and the actions only. */ bare?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tone = tf.fit === "infeasible" ? "error" : tf.fit === "tight" ? "warn" : "ok";
  const headline = fitHeadline(tf);

  const goal = actions?.goal;
  const fixedDate = goal?.kind === "course" || goal?.kind === "exam";
  // Suggest whole or half hours, rounded up so the suggestion really fits.
  const neededHours = tf.requiredWeeklyHours ? Math.ceil(tf.requiredWeeklyHours * 2) / 2 : null;
  const availableStudyHours =
    tf.weeksAvailable !== null ? Math.max(1, Math.floor((tf.weeksAvailable * tf.weeklyHours) / PRACTICE_OVERHEAD)) : null;

  async function run(label: string, fn: () => Promise<void> | void) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const buttons: { label: string; run: () => Promise<void> | void; cost?: boolean }[] = [];
  if (actions && (tf.fit === "infeasible" || tf.fit === "tight") && neededHours && neededHours > tf.weeklyHours && neededHours <= 80) {
    buttons.push({ label: `Use ${neededHours} h/week`, run: () => actions.onApply({ weeklyHours: neededHours }) });
  }
  if (actions && tf.fit === "infeasible" && !fixedDate) {
    buttons.push({ label: `Move deadline to ${formatDate(tf.projectedFinish)}`, run: () => actions.onApply({ deadline: tf.projectedFinish }) });
  }
  if (actions?.onNarrow && tf.fit === "infeasible" && availableStudyHours) {
    const keep = fixedDate ? ", but keep every syllabus unit and everything the exams test" : "";
    buttons.push({
      label: "Narrow the plan to fit",
      cost: true,
      run: () =>
        actions.onNarrow!(
          `Fit the plan into about ${availableStudyHours} hours of study (what ${tf.weeksAvailable} weeks at ${tf.weeklyHours} h/week allows before practice and reviews). Merge or cut lower-priority concepts${keep}.`,
        ),
    });
  }
  if (actions && tf.overcommitted) {
    buttons.push({ label: "Edit study times", run: actions.onEditStudyTimes });
  }

  return (
    <div className={bare ? "fit bare" : `fit ${tone}`} role={tone === "error" && !bare ? "alert" : undefined}>
      {!bare && <strong>{headline}</strong>}
      <span>
        {tf.totalHours} h total ({tf.studyHours} h of study plus practice and reviews), finishing around {formatDate(tf.projectedFinish)}.
        {tf.fit === "infeasible" &&
          (approved
            ? ` To finish on time you'd need about ${tf.requiredWeeklyHours} h/week. Your tutor will prioritize what's tested most.`
            : ` You'd need about ${tf.requiredWeeklyHours} h/week, or a narrower plan.`)}
        {tf.fit === "tight" && " There's little room for missed lessons."}
        {tf.overcommitted && ` Your study times only add up to ${tf.profileWeeklyHours} h/week, less than this goal's ${tf.weeklyHours} h.`}
      </span>
      {buttons.length > 0 && (
        <div className="fit-actions">
          {buttons.map((b) => (
            <span key={b.label} className="row-end">
              <button type="button" className="btn secondary small" disabled={busy !== null} onClick={() => void run(b.label, b.run)}>
                {busy === b.label ? "Applying…" : b.label}
              </button>
              {b.cost && <ActionCost estimate={actions?.narrowCost} />}
            </span>
          ))}
        </div>
      )}
      {error && <span className="error-text">{error}</span>}
    </div>
  );
}

function DraftReview({ plan, actions }: { plan: PlanView; actions?: FitActionsProps }) {
  const { draft, timeFit } = plan.plan;
  const byKey = new Map(draft.concepts.map((c) => [c.key, c]));
  let n = 0;
  return (
    <div className="page">
      <div className="panel">
        <h2>The plan</h2>
        <p>{draft.summary}</p>
        <FitBanner tf={timeFit} {...(actions ? { actions } : {})} />
        <MadeLine target={{ kind: "plan", id: plan.id, what: "draft" }} />
      </div>

      {draft.milestones.map((m, i) => (
        <section key={m.title} className="milestone">
          <div className="milestone-head">
            <span className="badge soft">Milestone {i + 1}</span>
            <h2>{m.title}</h2>
            <span className="muted">{m.conceptKeys.reduce((s, k) => s + (byKey.get(k)?.sameAs ? 0 : (byKey.get(k)?.estHours ?? 0)), 0)} h</span>
          </div>
          <ol className="concepts">
            {m.conceptKeys.map((k) => {
              const c = byKey.get(k);
              if (!c) return null;
              n++;
              return (
                <li key={k} className="concept-row">
                  <span className="idx">{n}</span>
                  <div>
                    <div className="title">
                      {c.title}
                      {c.enrichment && <span className="badge muted">Extra</span>}
                      {c.big && <span className="badge soft" title="A whole subject in itself: it gets its own roadmap when you reach it">Big topic</span>}
                      {c.sameAs && <span className="badge soft" title="One concept, studied once: it is taught in your other goal and counts here when it is proficient there">In another goal</span>}
                      {c.coveredBy && <span className="badge soft" title="A goal you already have covers this topic: it is studied there, and counts here when that goal's roadmap is done">Covered by your goal</span>}
                    </div>
                    {/* Another goal of yours already teaches this (D93): it isn't planned again here. */}
                    {c.sameAs && <div className="hint">Studied in "{c.sameAs.goal}", as "{c.sameAs.title}". After you approve, its row's menu has <em>Study it here instead</em>.</div>}
                    <div className="hint"><InlineText text={c.masteryCriteria} /></div>
                    {c.anchorRef && <div className="hint">Syllabus: {c.anchorRef}</div>}
                  </div>
                  <div className="concept-meta">
                    <span className="badge muted">{PACK_LABEL[c.pack] ?? c.pack}</span>
                    <span className="hint">{c.sameAs ? "no hours here" : `${c.estHours} h`}</span>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="checkpoint"><strong>Checkpoint:</strong> {m.checkpoint}</p>
        </section>
      ))}

      <div className="panel">
        <h2>Capstone</h2>
        <p>{draft.capstone.description}</p>
        <ul className="rubric">{draft.capstone.rubric.map((r) => <li key={r}>{r}</li>)}</ul>
      </div>

      {draft.assumptions.length > 0 && (
        <div className="panel">
          <h2>Assumptions to check</h2>
          <ul className="rubric">{draft.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

interface Props {
  summary: GoalSummary;
  /** Reload the goal (after approval or a settings change). */
  onChanged: () => void;
  onEditStudyTimes: () => void;
  /** Shown in place of "Next: build your roadmap" while there is no draft (a research space's own start). */
  start?: ReactNode;
}

/** Build, review and approve a goal's roadmap (DESIGN §8.2). */
export function PlanBuilder({ summary, onChanged, onEditStudyTimes, start }: Props) {
  const { goal } = summary;
  const [plan, setPlan] = useState<PlanView | null>(summary.plan?.status === "draft" ? summary.plan : null);
  // A settings change recomputes the draft's time fit on the server; pick it up.
  useEffect(() => {
    if (summary.plan?.status !== "draft") return;
    // A new draft answers the changes that were asked for; until then (a cancel, a failure) they stay typed.
    if (summary.plan.id !== plan?.id) setFeedback("");
    setPlan(summary.plan);
  }, [summary.plan]);
  const [error, setError] = useState<{ message: string; problems?: string[] } | null>(null);
  /** Counts the changes to what the roadmap is planned from, which its estimate follows. */
  const [sourceChanges, setSourceChanges] = useState(0);
  const sourceChanged = () => setSourceChanges((n) => n + 1);
  /** Counts the planner's model changed on this page (MI1): the estimate follows it. */
  const [modelChanges, setModelChanges] = useState(0);
  const estimate = useGoalEstimate(goal.slug, `${plan?.id}:${summary.plan?.plan.timeFit.totalHours}:${sourceChanges}:${modelChanges}`);
  const costs = useActionEstimates(modelChanges);
  const [feedback, setFeedback] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [sourceText, setSourceText] = useState("");
  /** The syllabus or outline was read from this PDF: it is kept with the goal when the roadmap is built. */
  const [pdf, setPdf] = useState<ChosenPdf | null>(null);
  const pdfChoice = useChosenPdfChoice(pdf);
  const [hasSource, setHasSource] = useState(summary.sources.length > 0);
  const anchored = goal.kind === "course" || goal.kind === "exam";

  // Building goes through the queue (QP1): the gateway builds it whatever page is open, the queue's toast follows
  // the learner, and this page shows where its goal's item stands. The draft appears here when it's done.
  const { queue, queueChanged } = useQueue();
  const item = planItem(queue, goal.slug);
  const build = planBuildStatus(item);
  /** The choice for the PDF kept with the goal: on this page wherever its roadmap can be built. */
  const keptPdf = estimate?.pdf;
  /** What building costs with what is picked there. */
  const planCost = keptPdf ? keptPdf[shownPick(keptPdf)] : estimate?.plan;
  // Asking for another draft (PX3): the planner's prompt fresh, the same as the draft's, or edited.
  const prompts = usePromptChoice(plan ? { kind: "plan", goal: goal.slug, conceptId: null } : null, plan?.id);
  async function buildEdited(choice: PromptChoice): Promise<string | null> {
    try {
      queueChanged(await api.queuePlan(goal.slug, null, choice));
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  async function generate(withFeedback: string | null, prompt?: PromptChoice) {
    const problem = pdfProblem(pdf, sourceText, pdfChoice);
    if (problem) {
      setError({ message: problem });
      return;
    }
    setError(null);
    const scan = !!pdf && isScan(pdf) && !sourceText.trim();
    const source = anchored && sourceText.trim().length >= 20 ? sourceText.trim() : null;
    try {
      // The syllabus or outline is saved first: the plan follows it.
      if (source) await api.setSource(goal.slug, goal.kind === "exam" ? "exam_spec" : "syllabus", source);
      if ((source || scan) && pdf) await keepWithGoal(goal.slug, pdf, sourceText, pdfChoice);
      if (!source && !scan) await keepShownPick(goal.slug, keptPdf);
      queueChanged(await api.queuePlan(goal.slug, withFeedback, prompt));
    } catch (e) {
      // Not queued: what was typed stays.
      setError({ message: (e as Error).message });
      return;
    }
    if (source || scan) {
      setHasSource(true);
      setSourceText("");
      setPdf(null);
    }
    sourceChanged();
  }

  // Built: read the goal again for the draft; once the page holds it, the item has done its job and leaves the queue.
  const readyItem = item?.state === "ready" ? item : null;
  useEffect(() => {
    if (!readyItem) return;
    if (!draftIsOf(readyItem, summary.plan)) {
      onChanged();
      return;
    }
    void api.unqueueLesson(readyItem.id).then(queueChanged).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyItem?.id, summary.plan?.id]);

  /** A CSV course's draft not filled in yet (SC1b): what the planner's fill-in costs, and whether it is under way. */
  const unfilled = plan?.plan.madeFrom === "csv" && !plan.plan.filled;
  const [fillCost, setFillCost] = useState<Estimate | null>(null);
  const [filling, setFilling] = useState(false);
  useEffect(() => {
    if (!unfilled) return;
    let live = true;
    api.fillInCost(goal.slug).then((r) => live && setFillCost(r.estimate), () => live && setFillCost(null));
    return () => {
      live = false;
    };
  }, [unfilled, plan?.id, modelChanges]);
  async function fillIn() {
    setFilling(true);
    setError(null);
    try {
      const { plan: filled } = await api.fillInCsvDraft(goal.slug);
      setPlan(filled);
      onChanged();
    } catch (e) {
      setError({ message: (e as Error).message });
    } finally {
      setFilling(false);
    }
  }

  async function approve() {
    if (!plan) return;
    setApproving(true);
    setError(null);
    try {
      await api.approvePlan(goal.slug, plan.id);
      onChanged();
    } catch (e) {
      setError({ message: (e as Error).message });
      setApproving(false);
    }
  }

  async function reject() {
    if (!plan) return;
    setRejecting(true);
    setError(null);
    try {
      await api.rejectPlan(goal.slug, plan.id);
      setPlan(null);
      setFeedback("");
      onChanged();
    } catch (e) {
      setError({ message: (e as Error).message });
    } finally {
      setRejecting(false);
    }
  }

  if (build && build.kind !== "failed") {
    let title = "Building your roadmap";
    if (goal.space) title = "Planning your path through the material";
    if (plan) title = "Redoing your roadmap";
    // Waiting its turn, it is titled as the toast and the Queue page title it.
    if (item?.state === "waiting") title = queueTitle(item);
    // What is happening now: the queue's line about the item, until the draft is built and being opened.
    let now = <span className="thinking">{openingText("plan")}</span>;
    if (build.kind !== "ready" && queue && item) now = <QueueProgress {...itemProgress(queue, item)} />;
    return <BeingMadePanel title={title} now={now} hint={waitHint("plan")} item={item} />;
  }

  // The build failed: its panel says why. With no draft and nothing more to give, it has Try again and stands in
  // for the start ("Build my roadmap" would do the same). Where the page has its own way to build beside it, with
  // something that can be changed first (a syllabus to paste, a space's own start, the changes typed under a
  // draft), that button is the one to build again with: the panel has none, so there aren't two.
  const failedItem = item?.state === "failed" ? item : null;
  const failed = build?.kind === "failed" ? build : null;
  // (A scan is the document though there is no text of it.)
  const hasDocument = hasSource || !!keptPdf;
  const startAsksMore = anchored && !hasDocument;
  const showStart = !plan && !start && (!failed || startAsksMore);
  /** For the PDF kept with the goal: what is sent of it, wherever the roadmap can be built from here. */
  const keptPdfOptions = <KeptPdfOptions slug={goal.slug} kept={keptPdf} onChanged={sourceChanged} />;
  const buildCost = chosenPdfCost(pdf, sourceText, pdfChoice) ?? planCost;
  const buildsAgainElsewhere = !!plan || !!start || startAsksMore;
  function tryAgain() {
    if (!failedItem) return;
    setError(null);
    keepShownPick(goal.slug, keptPdf)
      .then(() => api.retryQueuedLesson(failedItem.id))
      .then(queueChanged, (e: Error) => setError({ message: e.message }));
  }

  return (
    <>
      {!plan && start}
      {showStart && (
        <div className={`panel next ${startAsksMore ? "stacked" : ""}`}>
          <div>
            <h2>Next: build your roadmap</h2>
            <p className="muted">
              Your tutor breaks the goal into concepts, orders them so each builds on the last, groups them into milestones with
              checkpoints, and checks the whole thing against your time.
            </p>
            {startAsksMore && (
              <label className="field" style={{ marginTop: 14 }}>
                <span>
                  {goal.kind === "exam" ? "Upload or paste the exam outline" : "Upload or paste your syllabus"} <em>strongly recommended: the plan follows it exactly</em>
                </span>
                <FileTextButton maxChars={60000} onText={(text) => setSourceText(text)} onPdf={setPdf} />
                {pdf && (
                  <span className="hint">
                    <strong>{pdf.file.name}</strong> is kept with this goal on this computer.{" "}
                    <button type="button" className="link" onClick={() => setPdf(null)}>Use only the text below</button>
                  </span>
                )}
                <textarea rows={5} value={sourceText} maxLength={60000} placeholder="Weeks, units, readings, exam dates…" onChange={(e) => setSourceText(e.target.value)} />
              </label>
            )}
            {pdf && (
              <div className="pdf-options">
                <ChosenPdfOptions pdf={pdf} box={sourceText} choice={pdfChoice} onChange={setPdf} />
              </div>
            )}
            {anchored && hasDocument && <p className="hint" style={{ marginTop: 8 }}>✓ Using your {goal.kind === "exam" ? "exam outline" : "syllabus"}.</p>}
            {!pdf && keptPdfOptions}
          </div>
          <div className="cta">
            <button type="button" className="btn" onClick={() => void generate(null)}>Build my roadmap</button>
            {buildCost && <CostHint estimate={buildCost} />}
            <ModelChoice role="planner" onChanged={() => setModelChanges((n) => n + 1)} />
          </div>
        </div>
      )}

      {failed && failedItem && (
        <CouldntBeMadePanel
          title={queueTitle(failedItem)}
          progress={queue ? itemProgress(queue, failedItem) : null}
          message={failed.message}
          cost={planCost}
          onRetry={buildsAgainElsewhere ? undefined : tryAgain}
        />
      )}
      {failed && !buildsAgainElsewhere && keptPdfOptions}

      {error && (
        <div className="alert error" role="alert">
          {error.message}
          {error.problems && error.problems.length > 0 && (
            <details style={{ marginTop: 6 }}>
              <summary>What went wrong</summary>
              <ul>{error.problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      {plan && (
        <>
          <div className="panel next">
            <div>
              <h2>Review your draft roadmap</h2>
              <p className="muted">
                {plan.plan.draft.concepts.length} concepts in {plan.plan.draft.milestones.length} milestones,{" "}
                {plan.plan.madeFrom === "csv" && !plan.plan.filled ? "made from your CSV, in its order, with no model" : plan.plan.filled ? <>made from your CSV, in its order, filled in by <code>{plan.plan.model}</code></> : <>planned by <code>{plan.plan.model}</code></>}. Approve it, ask
                for changes below, or reject it.
              </p>
              {unfilled && (
                <div className="fill-in">
                  <button type="button" className="btn secondary" disabled={filling || approving || rejecting} onClick={() => void fillIn()}>
                    {filling ? "Filling in…" : "Fill in the details"}
                  </button>
                  {fillCost && <CostHint estimate={fillCost} />}
                  <ModelChoice role="planner" disabled={filling} onChanged={() => setModelChanges((n) => n + 1)} />
                  <p className="hint">The planner writes what mastering each lesson means, how long it takes and which earlier lessons it builds on. Your lessons, their order and their groups stay as your CSV has them.</p>
                </div>
              )}
              <RoadmapCost estimate={estimate} />
            </div>
            <div className="cta">
              <button type="button" className="btn" disabled={approving || rejecting || filling} onClick={() => void approve()}>
                {approving ? "Approving…" : "Approve roadmap"}
              </button>
              <ActionCost estimate={costs?.sorting} per="afterwards" />
              {/* Not this one: the draft is put aside and the page is back to "Build my roadmap". Nothing is spent. */}
              <ConfirmButton className="btn ghost small" ask="Reject this draft?" yes="Reject it" disabled={approving || rejecting || filling} onConfirm={() => void reject()}>
                Reject draft
              </ConfirmButton>
            </div>
          </div>
          <DraftReview
            plan={plan}
            actions={{
              goal,
              onApply: async (patch) => {
                await api.updateGoal(goal.slug, patch);
                onChanged();
              },
              onNarrow: (feedback) => void generate(feedback),
              narrowCost: planCost,
              onEditStudyTimes,
            }}
          />
          <div className="panel">
            <h2>Want changes?</h2>
            <textarea
              rows={3}
              value={feedback}
              maxLength={2000}
              placeholder="e.g. Fewer concepts and more practice. Skip proofs. Spend more time on SVD."
              onChange={(e) => setFeedback(e.target.value)}
            />
            <PromptChoiceControl how={prompts.how} onPick={prompts.pick} same={prompts.same} what="draft" learnerName={prompts.learnerName} />
            {prompts.editing && (
              <PromptEditorDialog
                target={{ kind: "plan", goal: goal.slug, conceptId: null }}
                about="a new roadmap draft"
                start={startFor(prompts.same)}
                same={prompts.same}
                onBuild={buildEdited}
                onClose={() => prompts.setEditing(false)}
              />
            )}
            {keptPdfOptions}
            <div className="actions">
              <button type="button" className="btn secondary" disabled={filling} onClick={() => void generate(feedback.trim() || null, prompts.choice)}>
                {feedback.trim() ? "Redo with these changes" : "Try a different draft"}
              </button>
              {planCost && <CostHint estimate={planCost} />}
              <ModelChoice role="planner" onChanged={() => setModelChanges((n) => n + 1)} />
              <button type="button" className="btn" disabled={approving || filling} onClick={() => void approve()}>
                {approving ? "Approving…" : "Approve roadmap"}
              </button>
              <ActionCost estimate={costs?.sorting} per="afterwards, placing its concepts in subjects" />
            </div>
          </div>
        </>
      )}
    </>
  );
}
