import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { CostHint, useModelsChanged, MoreWith } from "./CostEstimate.tsx";
import { ModelChoice } from "./ModelChoice.tsx";
import { FigureStatus, type FigureStage } from "./FigureBlock.tsx";
import { InlineText, MathText } from "./MathText.tsx";
import { tellTutored } from "./PluginWidget.tsx";
import { ToLatest, useLatestMessage } from "./chatScroll.tsx";
import { keptAfterStop, SendOrStop, sendsOnEnter, stopOnEscape, submitLikeItsButton, StoppedNote, StopStatus, useReplyStop } from "./StopReply.tsx";

/** What a settled proposal says under its changes. */
const SETTLED: Record<Exclude<api.RoadmapProposal["status"], "proposed">, string> = {
  applied: "Applied to your roadmap.",
  discarded: "Put aside: nothing was changed.",
  stale: "Not applied: the roadmap has changed since this was proposed.",
};

/** The conversation with a new turn after it; a turn that didn't come (a reply cut off) changes nothing. */
export function withTurn(view: api.GoalTutorView | null, turn: api.GoalMessage[] | undefined): api.GoalTutorView | null {
  if (!view || !turn) return view;
  return { ...view, messages: [...view.messages, ...turn] };
}

/**
 * The tutor on a goal's page (D94), in the panel docked at the right as every tutor is: ask about the plan, or say what should change in the roadmap.
 * A change is proposed first, line by line; nothing changes until "Apply to my roadmap".
 */
export function GoalTutor({ slug, open, beside, onChanged }: { slug: string; /** The block of a plugin's figure open beside it (a game): what is asked is likely about that. */ beside?: string | undefined; /** Its panel is showing. */ open: boolean; onChanged: () => void }) {
  const [view, setView] = useState<api.GoalTutorView | null>(null);
  const [question, setQuestion] = useState("");
  const [waiting, setWaiting] = useState<string | null>(null);
  /** The reply's figure, while it is drawn or checked (D166): a card stands where it will be. */
  const [figureStage, setFigureStage] = useState<FigureStage | null>(null);
  /** The question last stopped (TS1): it stays, with no reply, until the next is asked. */
  const [stopped, setStopped] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const replyStop = useReplyStop(() => box.current?.focus());
  const [settling, setSettling] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const thread = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    setView(null);
    api.goalTutor(slug).then((v) => current && setView(v), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [slug]);
  // The tutor's model changed (MI2): what a question costs read again; the conversation stays.
  const models = useModelsChanged();
  useEffect(() => {
    if (!models) return;
    let current = true;
    api.goalTutor(slug).then((v) => current && setView((was) => (was ? { ...was, ask: v.ask } : v)), () => {});
    return () => {
      current = false;
    };
  }, [models, slug]);

  const ask = async () => {
    const q = question.trim();
    if (q.length < 2 || waiting) return;
    setWaiting(q);
    setStopped(null);
    setQuestion("");
    setError(null);
    const signal = replyStop.begin();
    tellTutored(beside, "asked");
    const savedBefore = view?.messages.length ?? 0;
    try {
      const turn = await api.askGoalTutor(slug, q, signal, setFigureStage, beside);
      setView((v) => withTurn(v, turn));
      tellTutored(beside, "answered");
    } catch (e) {
      if (signal.aborted) showStopped(q, savedBefore);
      else {
        setError((e as Error).message);
        setQuestion(q);
      }
    } finally {
      replyStop.finish(signal);
      setWaiting(null);
      setFigureStage(null);
    }
  };
  /**
   * Stopped: the question stays, with no reply; nothing of it is kept. A Stop that came just after the tutor kept the
   * turn is found by reading the conversation again: the turn then shows as kept.
   */
  const showStopped = (q: string, savedBefore: number) => {
    setStopped(q);
    void api
      .goalTutor(slug)
      .catch(() => null)
      .then((saved) => {
        if (!saved || !keptAfterStop(savedBefore, saved.messages)) return;
        setView((v) => (v ? { ...v, messages: saved.messages } : v));
        setStopped((s) => (s === q ? null : s));
        tellTutored(beside, "answered");
      });
  };
  const startOver = async () => {
    try {
      await api.clearGoalTutor(slug);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setView((v) => (v ? { ...v, messages: [] } : v));
    setStopped(null);
  };
  const settle = async (id: number, what: "apply" | "discard") => {
    setSettling(id);
    setError(null);
    try {
      const message = await api.settleRoadmapProposal(slug, id, what);
      setView((v) => (v ? { ...v, messages: v.messages.map((m) => (m.id === id ? message : m)) } : v));
      if (message.proposal?.status === "applied") onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSettling(null);
    }
  };
  const messages = view?.messages ?? [];
  // Opened on the latest message, again each time the panel opens (a hidden thread can't be scrolled); followed while
  // the learner is at the latest, with an arrow back when they scrolled up.
  const sent = messages.filter((m) => m.role === "user").length + (waiting ? 1 : 0);
  const latest = useLatestMessage(thread, `${messages.length}|${waiting ?? ""}|${figureStage ?? ""}`, sent, open);

  return (
    <div className="goal-tutor">
      {/* The explanation is for a first look: once there is a conversation, the thread takes its place. */}
      {view && messages.length === 0 && !waiting && !stopped && <p className="hint">Ask about this plan, or say what should change (add or drop a concept, reorder, rename, mark something you know). Changes are proposed first; nothing changes until you apply them.</p>}
      {/* (Always there, so the question stays at the foot of the panel.) */}
      <div className="goal-tutor-thread tutor-log" ref={thread}>
          {messages.map((m) => (
            <div key={m.id} className={m.role === "user" ? "bubble user" : "bubble assistant"}>
              <MathText text={m.text} />
              {m.couldNot && <p className="hint">No change is proposed: {m.couldNot}</p>}
              {m.proposal && (
                <div className={`roadmap-proposal ${m.proposal.status}`}>
                  <strong>{m.proposal.status === "applied" ? "Changes made" : "Proposed changes"}</strong>
                  <ul>
                    {m.proposal.lines.map((l, i) => <li key={i}><InlineText text={l} /></li>)}
                  </ul>
                  {m.proposal.status === "proposed" ? (
                    <div className="actions">
                      {/* Applying calls no model. */}
                      <button type="button" className="btn small" disabled={settling !== null} onClick={() => void settle(m.id, "apply")}>{settling === m.id ? "Applying…" : "Apply to my roadmap"}</button>
                      <button type="button" className="btn ghost small" disabled={settling !== null} onClick={() => void settle(m.id, "discard")}>Not now</button>
                    </div>
                  ) : (
                    <p className="hint" role="status">{SETTLED[m.proposal.status]}{m.proposal.problem ? ` ${m.proposal.problem} Ask again for a version that fits.` : ""}</p>
                  )}
                </div>
              )}
            </div>
          ))}
          {stopped && !waiting && (
            <>
              <div className="bubble user">{stopped}</div>
              <StoppedNote />
            </>
          )}
          {waiting && (
            <>
              <div className="bubble user">{waiting}</div>
              <p className="hint" role="status">The tutor is answering…</p>
              {figureStage && <FigureStatus stage={figureStage} />}
            </>
          )}
          <ToLatest away={latest.away} onClick={latest.toLatest} />
      </div>
      <StopStatus stopped={!!stopped && !waiting} />
      {error && <p className="error-text" role="alert">{error}</p>}
      <form
        className="goal-tutor-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <div className="chat-box" onClick={(e) => e.target === e.currentTarget && box.current?.focus()}>
          <textarea
            rows={1}
            value={question}
            maxLength={2000}
            placeholder={beside ? "Ask about what you have open, or your plan" : "Ask about your plan, or say what to change"}
            aria-label="Your question or request for the tutor"
            onChange={(e) => setQuestion(e.target.value)}
            ref={box}
            onKeyDown={(e) => {
              if (stopOnEscape(e, !!waiting, () => replyStop.stop())) return;
              if (sendsOnEnter(e)) submitLikeItsButton(e.currentTarget.form);
            }}
          />
          {/* While the tutor answers, Stop takes Ask's place. */}
          <SendOrStop busy={!!waiting} onStop={() => replyStop.stop()}>
            <button type="submit" className="btn" disabled={question.trim().length < 2 || !view?.ask}>Ask</button>
          </SendOrStop>
        </div>
      </form>
      <div className="tutor-ask-row tutor-foot">
        {/* What a question costs, always in sight. */}
        <span className="hint">{view?.ask?.estimate && <CostHint estimate={view.ask.estimate} per="question" />}{view?.ask?.estimate && <MoreWith most={view.ask.more} />}</span>
        <ModelChoice role="tutor" compact />
        {messages.length > 0 && (
          <ConfirmButton className="link" ask="Clear this conversation? Changes already applied stay." yes="Clear it" onConfirm={() => void startOver()}>
            Start over
          </ConfirmButton>
        )}
      </div>
      {view && !view.ask && <p className="hint">Connect a model in Settings to ask.</p>}
    </div>
  );
}
