import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { AssessmentView, PracticeItem } from "./api.ts";
import { BeingMadePanel, CouldntBeMadePanel, TakenOutPanel } from "./BeingMadePanel.tsx";
import { CostHint } from "./CostEstimate.tsx";
import type { Estimate } from "./api.ts";
import { ItemCard } from "./Practice.tsx";
import { PhoneAnswers } from "./PhoneLink.tsx";
import { QueueProgress } from "./QueueProgress.tsx";
import { openingText, queueTitle, waitHint } from "./queueItems.ts";
import { useCheckpointQueue } from "./useCheckpointQueue.ts";
import { useCheckTools } from "./CheckTools.tsx";

export type AssessmentStart = { id: string } | { kind: "diagnostic" } | { kind: "checkpoint"; milestoneId: string };

const pct = (s: number) => `${Math.round(s * 100)}%`;

/**
 * A starting-point check or a checkpoint exam (M6): questions from the concepts' own packs, answered
 * once each with no hints or solutions; results (and every answer's feedback) when it's finished.
 */
export function Assessment({ slug, goalStatement, start, onExit, onQueueChanged, onOpenGoal = () => {} }: { slug: string; goalStatement: string; start: AssessmentStart; onExit: () => void; /** The queue changed from here (a checkpoint was put in it): the toast reads it again. */ onQueueChanged?: () => void; /** Open a goal the tutor beside the check suggested. */ onOpenGoal?: (slug: string) => void }) {
  const [a, setA] = useState<AssessmentView | null>(null);
  const [progress, setProgress] = useState<{ concept: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // A new assessment starts only when the learner says so (with a pledge where required, M6b).
  const [go, setGo] = useState("id" in start);
  const [pledgeRequired, setPledgeRequired] = useState<boolean | null>(null);
  const [startCost, setStartCost] = useState<Estimate | null>(null);
  const [pledge, setPledge] = useState(false);
  // Whether the goal asks for answers on one's own: a new check starts with the pledge, and an open one is closed-book (CT1).
  useEffect(() => {
    api
      .listAssessments(slug)
      .then((r) => {
        setPledgeRequired(r.pledgeRequired);
        // What writing (and grading) these questions takes, as shown on the goal page.
        if (!("id" in start)) setStartCost((start.kind === "diagnostic" ? r.estimates?.diagnostic : r.estimates?.checkpoints[start.milestoneId]) ?? null);
      })
      .catch(() => setPledgeRequired(true)); // unsure: ask, rather than hit the server's refusal
  }, [slug, start]);

  // A checkpoint is made through the queue (CQ1), so it keeps being made whatever page is open; the starting-point
  // check is written here, while the learner waits.
  const queued = !("id" in start) && start.kind === "checkpoint";
  const { status, retry } = useCheckpointQueue({
    slug,
    milestoneId: queued ? start.milestoneId : null,
    go: go && queued,
    pledge,
    onReady: setA,
    onChanged: onQueueChanged,
  });
  useEffect(() => {
    if ("id" in start) {
      api.getAssessment(start.id).then(setA).catch((e: Error) => setError(e.message));
      return;
    }
    if (!go || queued) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    void api
      .createAssessment(slug, { ...(start.kind === "checkpoint" ? { kind: "checkpoint", milestoneId: start.milestoneId } : { kind: "diagnostic" }), pledge }, (e) => {
        if (e.type === "progress") setProgress(e);
        else if (e.type === "done") setA(e.assessment);
        else if (e.type === "error") setError(e.message);
        else if (e.type === "cancelled") setError("This assessment was replaced by a newer one. Go back to the goal to continue that one.");
      }, ctrl.signal)
      .catch((e: Error) => e.name !== "AbortError" && setError(e.message));
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pledge is fixed once started
  }, [slug, start, go, queued]);

  // The Graph, Notes and the tutor beside the check while it is open (CT1); the tutor only where it isn't closed-book.
  const tools = useCheckTools({ slug, assessmentId: a?.status === "open" ? a.id : null, tutor: pledgeRequired === false, onOpenGoal });

  const title = a?.kind === "checkpoint" || ("kind" in start && start.kind === "checkpoint") ? `Checkpoint${a?.milestoneTitle ? `: ${a.milestoneTitle}` : ""}` : "Find your starting point";
  const items = a?.items ?? [];
  const answered = items.filter((i) => i.attempts.some((t) => t.kind === "answer")).length;

  async function finish() {
    if (!a) return;
    setBusy(true);
    setError(null);
    try {
      setA(await api.finishAssessment(a.id));
      setConfirm(false);
      window.scrollTo(0, 0); // the results are at the top
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    // Answer on my phone (PH11): an open checkpoint's questions, each once; one answered there is read again here.
    <PhoneAnswers target={a?.status === "open" ? `/api/assessments/${a.id}` : null} onGraded={() => a && void api.getAssessment(a.id).then(setA).catch(() => {})}>
    {(phoneButton) => (
    <section className={`page assessment workspace ${tools.open ? "with-tutor" : ""}`}>
      {tools.node}
      <div className="page-head">
        <div className="head-row">
          <button type="button" className="btn ghost small" onClick={onExit}>← {goalStatement}</button>
          {a?.status === "open" && (
            <span className="row-end">
              <span className="badge muted">{answered} of {items.length} answered</span>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => void api.abandonAssessment(a.id).then(onExit, (e: Error) => setError(e.message))}
                title="Your answers so far won't count"
              >
                Leave without finishing
              </button>
            </span>
          )}
        </div>
        <h1>{title}</h1>
        {a?.status !== "done" && (
          <p className="lede">
            {a?.kind === "checkpoint" || ("kind" in start && start.kind === "checkpoint")
              ? `${a?.checkpoint ?? "Show what this milestone covered."} Pass with 80%.`
              : "A few questions spread across your roadmap. Concepts you already know are placed out, and your lessons start past them."}{" "}
            One answer each, no hints, and you'll see how you did at the end.
          </p>
        )}
      </div>

      {phoneButton && <div className="step-tools">{phoneButton}</div>}

      {error && <p className="alert error" role="alert">{error}</p>}

      {!go && !error && (
        <div className="panel next">
          <div>
            {pledgeRequired && (
              <label className="check">
                <input type="checkbox" checked={pledge} onChange={(e) => setPledge(e.target.checked)} />
                <span>I'll answer on my own, without notes, other people, or other AI tools.</span>
              </label>
            )}
            <p className="hint">{pledgeRequired ? "This goal is strict (or its course allows no outside help), so assessments start with this pledge." : "Take it when you have about 10 quiet minutes."}</p>
          </div>
          <div className="cta">
            <button type="button" className="btn" disabled={pledgeRequired === null || (pledgeRequired && !pledge)} onClick={() => setGo(true)}>Start</button>
            {startCost && <CostHint estimate={startCost} />}
          </div>
        </div>
      )}

      {go && !a && !error && !queued && (
        <div className="panel" aria-live="polite">
          <p className="muted thinking">{progress ? `Writing questions on ${progress.concept} (${progress.done + 1} of ${progress.total})` : "Choosing what to ask"}</p>
          <p className="hint">Every question is checked before you see it.</p>
        </div>
      )}

      {go && !a && !error && queued && <CheckpointBeingMade status={status} onRetry={retry} />}

      {a?.status === "done" && a.result && (
        <div className="panel result">
          <h2>
            {a.kind === "checkpoint"
              ? a.result.passed
                ? `Passed with ${pct(a.score ?? 0)}.`
                : `${pct(a.score ?? 0)}: not passed yet.`
              : a.result.placed.length
                ? `You placed out of ${a.result.placed.length} concept${a.result.placed.length === 1 ? "" : "s"}.`
                : "You're starting at the beginning."}
          </h2>
          <ul className="result-bars">
            {a.result.concepts.map((c) => (
              <li key={c.conceptId}>
                <span>{c.title}</span>
                <span className="usage-bar" aria-hidden="true"><span style={{ width: `${Math.max(2, c.score * 100)}%` }} /></span>
                <span className="num">{pct(c.score)}{c.answered < c.total ? ` (${c.total - c.answered} unanswered)` : ""}</span>
              </li>
            ))}
          </ul>
          <p className="muted">
            {a.kind === "checkpoint"
              ? a.result.passed
                ? "The next milestone is open."
                : "Your next lessons focus on what you missed. Take it again when you're ready."
              : "Your roadmap now starts at your frontier. Answers and solutions are below."}
          </p>
          <div className="actions"><button type="button" className="btn" onClick={onExit}>Back to goal</button></div>
        </div>
      )}

      {a?.status === "done" && items.length > 0 && <h2 className="section-title">Your answers</h2>}
      {items.map((item: PracticeItem, i) => (
        <ItemCard key={`${item.id}-${a?.status}`} item={item} n={i + 1} onUpdate={(u) => setA((s) => (s ? { ...s, items: s.items.map((x) => (x.id === u.id ? u : x)) } : s))} band={a?.band ?? null} />
      ))}

      {a?.status === "open" && (
        <div className="panel next">
          <div>
            <h2>{answered === items.length ? "All answered" : `${items.length - answered} left`}</h2>
            <p className="muted">{answered === items.length ? "Finish to see your results." : "Unanswered questions count as wrong."}</p>
          </div>
          {confirm || answered === items.length ? (
            <div className="cta">
              <button type="button" className="btn" disabled={busy} onClick={() => void finish()}>{busy ? "Scoring…" : "Finish"}</button>
              {answered < items.length && <button type="button" className="btn ghost small" onClick={() => setConfirm(false)}>Keep answering</button>}
            </div>
          ) : (
            <button type="button" className="btn secondary" onClick={() => setConfirm(true)}>Finish now…</button>
          )}
        </div>
      )}
    </section>
    )}
    </PhoneAnswers>
  );
}

/**
 * A checkpoint while it is made through the queue (CQ1): what is happening, that it goes on in the background, and a
 * way to try again when it failed or was taken out of the queue.
 */
function CheckpointBeingMade({ status, onRetry }: { status: ReturnType<typeof useCheckpointQueue>["status"]; onRetry: () => void }) {
  if (status.kind === "failed") {
    const title = status.progress ? queueTitle(status.progress.item) : "Your checkpoint couldn’t be made";
    return <CouldntBeMadePanel title={title} progress={status.progress} message={status.message} cost={undefined} onRetry={onRetry} />;
  }
  if (status.kind === "stopped") return <TakenOutPanel kind="checkpoint" cost={undefined} onPutBack={onRetry} />;
  if (status.kind === "idle") {
    return (
      <div className="panel" aria-live="polite">
        <p className="muted thinking">Choosing what to ask</p>
        <p className="hint">Every question is checked before you see it.</p>
      </div>
    );
  }
  const now = status.kind === "ready" ? <span className="thinking">{openingText("checkpoint")}</span> : <QueueProgress {...status.progress} />;
  return (
    <>
      <BeingMadePanel title={queueTitle(status.progress.item)} now={now} hint={waitHint("checkpoint")} item={status.progress.item} />
      <p className="hint">Every question is checked before you see it.</p>
    </>
  );
}
