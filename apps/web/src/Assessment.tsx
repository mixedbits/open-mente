import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { AssessmentView, PracticeItem, PromptChoice } from "./api.ts";
import { BeingMadePanel, CouldntBeMadePanel, TakenOutPanel } from "./BeingMadePanel.tsx";
import { ActionCost, CostHint } from "./CostEstimate.tsx";
import { MadeLine } from "./HowMade.tsx";
import type { Estimate } from "./api.ts";
import { ItemCard } from "./Practice.tsx";
import { PhoneAnswers } from "./PhoneLink.tsx";
import { PromptMenu } from "./PromptChoice.tsx";
import { useQueue } from "./queueContext.ts";
import { QueueProgress } from "./QueueProgress.tsx";
import { openingText, queueTitle, waitHint } from "./queueItems.ts";
import { useCheckpointQueue } from "./useCheckpointQueue.ts";
import { useCheckTools } from "./CheckTools.tsx";
import { ReportCardButton } from "./reportCard/ReportCardButton.tsx";

/**
 * Which check the page is for: one already made (by its id), or one to make: the starting-point check or a milestone's
 * checkpoint. `following`: it is already in the queue, so the page follows it rather than offering Start (PQ2).
 */
export type AssessmentStart = { id: string } | { kind: "diagnostic"; following?: boolean } | { kind: "checkpoint"; milestoneId: string };

const pct = (s: number) => `${Math.round(s * 100)}%`;

/** When a question's latest answer was given ("" when it has none). */
function answeredAt(item: PracticeItem): string {
  return [...item.attempts].reverse().find((t) => t.kind === "answer")?.ts ?? "";
}

/**
 * The questions whose answer changed somewhere else (the phone, PH11) between two readings of the check: their cards
 * are made afresh so the box shows it. A card's own answers don't remake it, so focus stays where it is (CQ2).
 */
export function remadeCards(made: Record<string, number>, before: PracticeItem[], after: PracticeItem[]): Record<string, number> {
  const next = { ...made };
  for (const item of after) {
    const was = before.find((x) => x.id === item.id);
    if (was && answeredAt(was) !== answeredAt(item)) next[item.id] = (next[item.id] ?? 0) + 1;
  }
  return next;
}

/** What Finish says: scoring, waiting for an answer still being graded, or ready. */
function finishLabel(busy: boolean, grading: number): string {
  if (busy) return "Scoring…";
  if (grading > 0) return "Grading your answer…";
  return "Finish";
}

/**
 * A starting-point check or a checkpoint exam (M6): questions from the concepts' own packs, answered with no hints or
 * solutions, each answer changeable until it's finished (CQ2); results (and every answer's feedback) then.
 */
export function Assessment({ slug, goalStatement, start, onExit, onQueueChanged, onOpenGoal = () => {}, onReadLesson }: { slug: string; goalStatement: string; start: AssessmentStart; onExit: () => void; /** The queue changed from here (a check was put in it): the toast reads it again. */ onQueueChanged?: () => void; /** Open a goal the tutor beside the check suggested. */ onOpenGoal?: (slug: string) => void; /** Read a finished lesson again, from the report card's concept names. */ onReadLesson?: (sessionId: string) => void }) {
  const [a, setA] = useState<AssessmentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  // A new assessment starts only when the learner says so (with a pledge where required, M6b).
  const [go, setGo] = useState("id" in start || ("following" in start && !!start.following));
  const [pledgeRequired, setPledgeRequired] = useState<boolean | null>(null);
  const [startCost, setStartCost] = useState<Estimate | null>(null);
  // What making each check costs, for Make a different one (PX4).
  const [checkCosts, setCheckCosts] = useState<{ diagnostic: Estimate; checkpoints: Record<string, Estimate> } | null>(null);
  // The open check being made again in its place (PX4), while the new one is made.
  const [remakeOf, setRemakeOf] = useState<AssessmentView | null>(null);
  const [pledge, setPledge] = useState(false);
  // Whether the goal asks for answers on one's own: a new check starts with the pledge, and an open one is closed-book (CT1).
  useEffect(() => {
    api
      .listAssessments(slug)
      .then((r) => {
        setPledgeRequired(r.pledgeRequired);
        setCheckCosts(r.estimates ?? null);
        // What writing (and grading) these questions takes, as shown on the goal page.
        if (!("id" in start)) setStartCost((start.kind === "diagnostic" ? r.estimates?.diagnostic : r.estimates?.checkpoints[start.milestoneId]) ?? null);
      })
      .catch(() => setPledgeRequired(true)); // unsure: ask, rather than hit the server's refusal
  }, [slug, start]);

  // A new check is made through the queue, so it keeps being made whatever page is open: a checkpoint (CQ1) and the
  // starting-point check (PQ2) alike. One already made is read as it is.
  const isNew = !("id" in start);
  const kind = "kind" in start ? start.kind : null;
  // A check made again (PX4) is followed through the queue the same way, for its milestone.
  let followed: string | null = "milestoneId" in start ? start.milestoneId : null;
  if (remakeOf) followed = remakeOf.milestoneId;
  const { status, retry, retryError } = useCheckpointQueue({
    slug,
    milestoneId: followed,
    go: (go && isNew) || remakeOf !== null,
    // A check made again was pledged when the one it replaces was asked for, where a pledge is needed.
    pledge: pledge || remakeOf !== null,
    onReady: (made) => {
      setA(made);
      setRemakeOf(null);
    },
    onChanged: onQueueChanged,
  });
  useEffect(() => {
    if ("id" in start) api.getAssessment(start.id).then(setA).catch((e: Error) => setError(e.message));
  }, [start]);

  // The Graph, Notes and the tutor beside the check while it is open (CT1); the tutor only where it isn't closed-book.
  const tools = useCheckTools({ slug, assessmentId: a?.status === "open" ? a.id : null, tutor: pledgeRequired === false, onOpenGoal });

  const title = a?.kind === "checkpoint" || ("kind" in start && start.kind === "checkpoint") ? `Checkpoint${a?.milestoneTitle ? `: ${a.milestoneTitle}` : ""}` : "Find your starting point";
  const items = a?.items ?? [];
  const answered = items.filter((i) => i.attempts.some((t) => t.kind === "answer")).length;
  // Answers being graded now: the check isn't finished under them, or they would come back too late to count.
  const [grading, setGrading] = useState(0);
  // How often each question's card was made afresh for an answer given elsewhere.
  const [remade, setRemade] = useState<Record<string, number>>({});

  /** Read the check again after an answer on the phone: a card whose answer changed there shows it. */
  async function readAfterPhone(check: AssessmentView) {
    const next = await api.getAssessment(check.id);
    setRemade((r) => remadeCards(r, check.items, next.items));
    setA(next);
  }

  /** A question as the check keeps it now, after an answer sent here wasn't taken (CQ2). */
  async function readQuestion(itemId: string): Promise<PracticeItem | undefined> {
    if (!a) return undefined;
    return (await api.getAssessment(a.id)).items.find((x) => x.id === itemId);
  }

  /** Back to the check a new one was to replace, once the new one couldn't be made. */
  async function backTo(check: AssessmentView) {
    try {
      setA(await api.getAssessment(check.id));
      setRemakeOf(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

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
    // Answer on my phone (PH11): an open checkpoint's questions, each once there (changed here, CQ2); one answered there is read again here.
    <PhoneAnswers target={a?.status === "open" ? `/api/assessments/${a.id}` : null} onGraded={() => a && void readAfterPhone(a).catch(() => {})}>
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
            No hints. You can change an answer until you finish, and you'll see how you did at the end.
          </p>
        )}
        {a && <MadeLine target={{ kind: "checkpoint", id: a.id, what: a.kind === "checkpoint" ? "checkpoint" : "check" }} />}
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

      {go && !a && !error && isNew && kind && <CheckBeingMade kind={kind} status={status} onRetry={retry} />}
      {remakeOf && !a && <CheckBeingMade kind={remakeOf.kind} status={status} onRetry={retry} />}
      {/* The new one couldn't be made: the one it was to replace is still open (and kept, if it was started). */}
      {remakeOf && !a && status.kind === "failed" && (
        <button type="button" className="btn secondary small" onClick={() => void backTo(remakeOf)}>Back to the check you had</button>
      )}
      {retryError && <p className="alert error" role="alert">{retryError}</p>}
      {a?.status === "open" && answered === 0 && (
        <MakeADifferentOne
          check={a}
          cost={a.kind === "diagnostic" ? checkCosts?.diagnostic : checkCosts?.checkpoints[a.milestoneId ?? ""]}
          onQueued={() => {
            setRemakeOf(a);
            setA(null);
          }}
        />
      )}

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
          <div className="actions">
            <button type="button" className="btn" onClick={onExit}>Back to goal</button>
            {a.kind === "checkpoint" && a.result.passed && a.milestoneId && <ReportCardButton slug={slug} milestoneId={a.milestoneId} {...(onReadLesson ? { onReadLesson } : {})} />}
          </div>
        </div>
      )}

      {a?.status === "done" && items.length > 0 && <h2 className="section-title">Your answers</h2>}
      {items.map((item: PracticeItem, i) => (
        <ItemCard key={`${item.id}-${a?.status}-${remade[item.id] ?? 0}`} item={item} n={i + 1} onUpdate={(u) => setA((s) => (s ? { ...s, items: s.items.map((x) => (x.id === u.id ? u : x)) } : s))} band={a?.band ?? null} onGrading={(on) => setGrading((n) => n + (on ? 1 : -1))} readAgain={() => readQuestion(item.id)} />
      ))}

      {a?.status === "open" && (
        <div className="panel next">
          <div>
            <h2>{answered === items.length ? "All answered" : `${items.length - answered} left`}</h2>
            <p className="muted">{answered === items.length ? "Finish to see your results." : "Unanswered questions count as wrong."}</p>
          </div>
          {confirm || answered === items.length ? (
            <div className="cta">
              <button type="button" className="btn" disabled={busy || grading > 0} onClick={() => void finish()}>{finishLabel(busy, grading)}</button>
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
 * **Make a different one** (PX4): before any answer, new questions in place of these, through the queue: fresh, or
 * the same prompt as last time from the ⌄ (a check's prompt is never edited). The open one is let go once the new
 * one is made.
 */
function MakeADifferentOne({ check, cost, onQueued }: { check: AssessmentView; cost: Estimate | undefined; onQueued: () => void }) {
  const { queueChanged } = useQueue();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Put it in the queue: returns why it couldn't be, or null. */
  async function make(prompt?: PromptChoice): Promise<string | null> {
    setAsking(true);
    try {
      queueChanged(await api.checkpointAgain(check.id, prompt));
      onQueued();
      return null;
    } catch (e) {
      setAsking(false);
      return (e as Error).message;
    }
  }
  return (
    <div className="actions">
      <button type="button" className="btn ghost small" disabled={asking} onClick={() => void make().then(setError)}>Make a different one</button>
      <PromptMenu target={{ kind: "checkpoint", assessment: check.id }} what="check" about="a different check" label="Prompt for a different one" editable={false} disabled={asking} onRun={make} />
      <ActionCost estimate={cost} />
      <span className="hint">Only before you answer anything: new questions in place of these.</span>
      {error && <span className="error-text" role="alert">{error}</span>}
    </div>
  );
}

/**
 * A check while it is made through the queue (a checkpoint, CQ1; the starting-point check, PQ2): what is happening,
 * that it goes on in the background, and a way to try again when it failed or was taken out of the queue.
 */
function CheckBeingMade({ kind, status, onRetry }: { kind: "diagnostic" | "checkpoint"; status: ReturnType<typeof useCheckpointQueue>["status"]; onRetry: () => void }) {
  if (status.kind === "failed") {
    const title = status.progress ? queueTitle(status.progress.item) : `Your ${kind === "diagnostic" ? "starting-point check" : "checkpoint"} couldn’t be made`;
    return <CouldntBeMadePanel title={title} progress={status.progress} message={status.message} cost={undefined} onRetry={onRetry} />;
  }
  if (status.kind === "stopped") return <TakenOutPanel kind={kind} cost={undefined} onPutBack={onRetry} />;
  if (status.kind === "idle") {
    return (
      <div className="panel" aria-live="polite">
        <p className="muted thinking">Choosing what to ask</p>
        <p className="hint">Every question is checked before you see it.</p>
      </div>
    );
  }
  const now = status.kind === "ready" ? <span className="thinking">{openingText(kind)}</span> : <QueueProgress {...status.progress} />;
  return (
    <>
      <BeingMadePanel title={queueTitle(status.progress.item)} now={now} hint={waitHint(kind)} item={status.progress.item} />
      <p className="hint">Every question is checked before you see it.</p>
    </>
  );
}
