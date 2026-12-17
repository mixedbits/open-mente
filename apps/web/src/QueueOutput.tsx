import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { OutputPrompt, OutputRecord, QueueItem } from "./api.ts";
import { applyOutputEvent, callHeading, NO_OUTPUT, roleLabel } from "./queueOutput.ts";

/** How close to the end a box must be scrolled to keep following what is written. */
const NEAR_END_PX = 24;

/** Raw text, whitespace kept, that follows the end as it grows, unless the reader has scrolled up. */
function FollowingText({ text, className }: { text: string; className: string }) {
  const box = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX;
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <pre ref={box} className={className} onScroll={onScroll}>
      {text}
    </pre>
  );
}

/** What a call was sent (QO3), closed until opened: the system prompt, then each message, as plain text. */
function PromptDetails({ prompt }: { prompt: OutputPrompt }) {
  return (
    <details className="queue-output-prompt">
      <summary>Prompt</summary>
      {prompt.system && (
        <>
          <span className="hint">System</span>
          <pre className="queue-output-text">{prompt.system}</pre>
        </>
      )}
      {prompt.messages.map((m, i) => (
        <div key={i} className="queue-output-message">
          <span className="hint">{roleLabel(m.role)}</span>
          <pre className="queue-output-text">{m.text}</pre>
        </div>
      ))}
    </details>
  );
}

/**
 * What the model calls of a queue item's build write, as they write it (QO1): for debugging. It reads what the
 * gateway keeps of the build while the app runs, and costs nothing. Followed again when the item is built again.
 */
export function QueueOutput({ item }: { item: QueueItem }) {
  const [record, setRecord] = useState<OutputRecord>(NO_OUTPUT);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setRecord(NO_OUTPUT);
    setError(null);
    api
      .followQueueOutput(item.id, (name, data) => setRecord((r) => applyOutputEvent(r, name, data)), abort.signal)
      .catch((e: Error) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
    // A new build of the item (tried again, models changed) is followed from its start.
  }, [item.id, item.startedAt]);

  return (
    <div className="queue-output">
      {error && <p className="error-text">{error}</p>}
      {record.trimmed && <p className="hint">Earlier output was let go of: only the last 200,000 characters are kept.</p>}
      {record.calls.length === 0 && <p className="hint">{record.ended ? "Nothing kept: what a build writes is kept while the app runs, and a lesson's or a roadmap's once it is made." : "Nothing written yet."}</p>}
      {record.calls.map((call) => (
        <div key={call.id} className="queue-output-call">
          <p className="queue-output-head">{callHeading(call)}</p>
          {call.prompt && <PromptDetails prompt={call.prompt} />}
          {call.thinking && (
            <>
              <span className="hint">Thinking</span>
              <FollowingText className="queue-output-text thinking" text={call.thinking} />
            </>
          )}
          <FollowingText className="queue-output-text" text={call.text} />
        </div>
      ))}
    </div>
  );
}
