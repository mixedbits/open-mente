import { useState, type ReactNode } from "react";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { InlineText } from "./MathText.tsx";

const dayOf = (at: string) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** What is done with the archived conversations: a goal's tutor's, a research space's, or the advisor's. */
interface Archive<M> {
  read: (at: string) => Promise<M[]>;
  /** Go on with one; the one going on is put away in its place. */
  goOn: (at: string) => Promise<void>;
  /** Delete one: those left. */
  remove: (at: string) => Promise<api.ArchivedConversation[]>;
}

/** The conversations with a goal's tutor (AR1), the advisor (AR2) or a research space's tutor (AR3) that were archived: each to read, go on with, or delete. It stands where the conversation does. */
export function EarlierConversations<M extends { role: string; text: string }>({ archive, archived, show, busy, onClose }: { archive: Archive<M>; archived: api.ArchivedConversation[]; /** What a message says, as it is shown. */ show: (message: M) => ReactNode; /** The tutor is answering in the conversation going on, which can't be put away meanwhile. */ busy: boolean; onClose: () => void }) {
  const [reading, setReading] = useState<{ which: api.ArchivedConversation; messages: M[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attempt = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const read = (which: api.ArchivedConversation) => attempt(async () => setReading({ which, messages: await archive.read(which.at) }));
  const goOn = (at: string) => attempt(async () => {
    await archive.goOn(at);
    onClose();
  });
  const remove = (at: string) => attempt(async () => {
    const left = await archive.remove(at);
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
        {reading ? reading.messages.map((m, i) => <div key={i} className={m.role === "user" ? "bubble user" : "bubble assistant"}>{show(m)}</div>) : (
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
