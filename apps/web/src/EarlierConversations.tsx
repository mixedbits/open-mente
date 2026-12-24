import { useState } from "react";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { InlineText, MathText } from "./MathText.tsx";

const dayOf = (at: string) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** The conversations with a goal's tutor that were archived (AR1): each to read, go on with, or delete. It stands where the conversation does. */
export function EarlierConversations({ slug, archived, busy, onDeleted, onContinued, onClose }: { slug: string; archived: api.ArchivedConversation[]; /** The tutor is answering in the conversation going on, which can't be put away meanwhile. */ busy: boolean; onDeleted: (left: api.ArchivedConversation[]) => void; onContinued: (now: Pick<api.GoalTutorView, "messages" | "archived">) => void; onClose: () => void }) {
  const [reading, setReading] = useState<{ which: api.ArchivedConversation; messages: api.GoalMessage[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attempt = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const read = (which: api.ArchivedConversation) => attempt(async () => setReading({ which, messages: await api.archivedGoalTutor(slug, which.at) }));
  const goOn = (at: string) => attempt(async () => {
    onContinued(await api.unarchiveGoalTutor(slug, at));
    onClose();
  });
  const remove = (at: string) => attempt(async () => {
    const { archived: left } = await api.deleteArchivedGoalTutor(slug, at);
    onDeleted(left);
    setReading(null);
    if (left.length === 0) onClose();
  });

  return (
    <>
      <div className="earlier-head">
        <button type="button" className="link" onClick={() => (reading ? setReading(null) : onClose())}>← {reading ? "Earlier conversations" : "Back to the conversation"}</button>
        {reading && (
          <span className="row-end">
            <button type="button" className="btn small" disabled={busy} title={busy ? "The tutor is answering in the other conversation: wait for it, or stop it there" : undefined} onClick={() => void goOn(reading.which.at)}>Continue it</button>
            <ConfirmButton key={reading.which.at} className="link" ask="Delete this conversation for good?" yes="Delete it" onConfirm={() => void remove(reading.which.at)}>Delete</ConfirmButton>
          </span>
        )}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="goal-tutor-thread tutor-log" key={reading?.which.at ?? "list"}>
        {reading ? reading.messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "bubble user" : "bubble assistant"}>
            <MathText text={m.text} />
            {m.couldNot && <p className="hint">No change is proposed: {m.couldNot}</p>}
            {m.proposal && (
              <div className={`roadmap-proposal ${m.proposal.status}`}>
                <strong>{{ applied: "Changes made", proposed: "Proposed changes", discarded: "Proposed, and put aside", stale: "Proposed, and not applied" }[m.proposal.status]}</strong>
                <ul>{m.proposal.lines.map((l, i) => <li key={i}><InlineText text={l} /></li>)}</ul>
              </div>
            )}
          </div>
        )) : (
          <ul className="earlier-list">
            {archived.map((c) => (
              <li key={c.at}>
                <button type="button" onClick={() => void read(c)}>
                  <strong><InlineText text={c.title || "A conversation"} /></strong>
                  <span className="hint">{dayOf(c.startedAt)} · {c.questions} question{c.questions === 1 ? "" : "s"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
