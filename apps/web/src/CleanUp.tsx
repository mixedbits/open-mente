import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { ChangeOffer, CleanUpStatus, ReplayOffer } from "./api.ts";
import { costText, modelsText } from "./CostEstimate.tsx";
import { ChangeLines } from "./CopyChanges.tsx";

/**
 * The whole copy cleaned up, and a new copy (RT4, D138). **Clean up this copy** (with its estimate, and what to clean
 * if the learner says) runs in the background, section by section; the copy's line says how far it is, with Cancel,
 * and then that a clean-up is ready, which opens its proposal. A new copy is offered the old copy's changes that still
 * fit. Nothing changes until **Make it** (D135).
 */

/** What a clean-up asks for when nothing is said, in the learner's words. */
export const GENERAL_CLEAN_UP =
  "Left empty, the tutor cleans up how the copy was read: page furniture, split words, broken tables, characters read wrongly and blocks of the wrong kind. The author's own text stays as it is.";

const changesWord = (n: number) => (n === 1 ? "1 change" : `${n} changes`);

/** How far a running clean-up is: "3 of 12 parts". */
export function partsDone(status: Extract<CleanUpStatus, { state: "running" }>): string {
  if (!status.total) return "starting";
  return `${status.done} of ${status.total} parts`;
}

/**
 * The clean-up in the copy's line: **Clean up this copy** with its estimate; while it runs, how far, with Cancel; then
 * "A clean-up is ready: N changes" to see it, or what went wrong.
 */
export function CleanUpLine({
  offer,
  status,
  onOpen,
  onCancel,
  onSee,
  onLeave,
}: {
  offer: ChangeOffer | null;
  status: CleanUpStatus | null;
  onOpen: () => void;
  onCancel: () => void;
  onSee: () => void;
  onLeave: () => void;
}) {
  if (!status) {
    const priced = offer && !offer.tooLong && offer.estimate ? offer.estimate : null;
    return (
      <span className="copy-clean-up">
        {" "}
        <button type="button" className="link" onClick={onOpen}>
          Clean up this copy
        </button>
        {priced && <span className="ask-cost" title={modelsText(priced)}>{costText(priced)}</span>}
      </span>
    );
  }
  if (status.state === "running") {
    return (
      <span className="copy-clean-up" role="status">
        {" "}Cleaning up your copy: {partsDone(status)}.{" "}
        <button type="button" className="link" onClick={onCancel}>Cancel</button>
      </span>
    );
  }
  if (status.state === "failed") {
    return (
      <span className="copy-clean-up" role="status">
        {" "}The clean-up failed: {status.error}{" "}
        <button type="button" className="link" onClick={onLeave}>Close</button>
      </span>
    );
  }
  const count = status.proposal.ops.length;
  if (!count) {
    return (
      <span className="copy-clean-up" role="status">
        {" "}The clean-up found nothing to change.{" "}
        <button type="button" className="link" onClick={onLeave}>Close</button>
      </span>
    );
  }
  return (
    <span className="copy-clean-up" role="status">
      {" "}A clean-up is ready: {changesWord(count)}.{" "}
      <button type="button" className="link" onClick={onSee}>See it</button>
      {" · "}
      <button type="button" className="link" onClick={onLeave}>Leave it</button>
    </span>
  );
}

/**
 * What to clean, and the button that starts it, with the estimate for what is written. `offer` is for `asked`: while
 * it is for other words than those written (still being worked out), there is no estimate and no start.
 */
export function CleanUpAsk({
  instructions,
  asked,
  offer,
  busy,
  onChange,
  onStart,
  onClose,
}: {
  instructions: string;
  asked: string;
  offer: ChangeOffer | null;
  busy: boolean;
  onChange: (text: string) => void;
  onStart: () => void;
  onClose: () => void;
}) {
  const current = asked === instructions.trim();
  // The offer to start on: for the words written, and not too long.
  const usable = current && offer && !offer.tooLong ? offer : null;
  return (
    <section className="panel copy-changes-list clean-up-ask" aria-label="Clean up this copy">
      <div className="head-row">
        <strong>Clean up this copy</strong>
        <button type="button" className="btn ghost small" onClick={onClose}>Close</button>
      </div>
      <label>
        What to clean? <span className="hint">(optional)</span>
        <textarea value={instructions} maxLength={600} rows={2} placeholder="Only the page furniture" onChange={(e) => onChange(e.target.value)} />
      </label>
      <p className="hint">{GENERAL_CLEAN_UP}</p>
      {current && offer?.tooLong && <p className="hint" role="status">Too long to clean up at once ({offer.calls} parts); name a section (“section 3”).</p>}
      {usable && <p className="hint">{scopeLine(usable)}</p>}
      {current && !offer && <p className="hint">Connect a model in Settings to clean up.</p>}
      <div className="row-end">
        <button type="button" className="btn small" disabled={!usable || busy} onClick={onStart}>
          {busy ? "Starting…" : "Clean up this copy"}
          {usable?.estimate && <span className="ask-cost" title={modelsText(usable.estimate)}>{costText(usable.estimate)}</span>}
        </button>
      </div>
    </section>
  );
}

/** "Goes through your copy section by section, in 12 parts, a call each. …" */
export function scopeLine(offer: ChangeOffer): string {
  const what = offer.scope === "the whole copy" ? "your copy" : offer.scope;
  const parts = offer.calls === 1 ? "1 part, one call" : `${offer.calls} parts, a call each`;
  return `Goes through ${what} section by section, in ${parts}. It runs while you read; nothing changes until you say so.`;
}

/** The estimate for what is written, or why it couldn't be had: said, not swallowed, so a start isn't left waiting on it unexplained. */
export async function priceCleanUp(sourceId: number, asked: string): Promise<{ asked: string; offer: ChangeOffer | null } | { error: string }> {
  try {
    return { asked, offer: await api.getCleanUpOffer(sourceId, asked) };
  } catch (e) {
    return { error: `The estimate couldn't be worked out: ${(e as Error).message}` };
  }
}

/** What to clean, with the estimate worked out again for what is written; and the start. `general`: the estimate for a general clean-up. */
export function CleanUpForm({ sourceId, general, onStarted, onClose }: { sourceId: number; general: ChangeOffer | null; onStarted: (status: CleanUpStatus) => void; onClose: () => void }) {
  const [instructions, setInstructions] = useState("");
  const [priced, setPriced] = useState<{ asked: string; offer: ChangeOffer | null }>({ asked: "", offer: general });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = instructions.trim();
  useEffect(() => {
    setError(null);
    if (!asked) return setPriced({ asked: "", offer: general });
    let live = true;
    const t = setTimeout(() => {
      void priceCleanUp(sourceId, asked).then((priced) => {
        if (!live) return;
        if ("error" in priced) setError(priced.error);
        else setPriced(priced);
      });
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [asked, sourceId, general]);
  async function start() {
    setBusy(true);
    setError(null);
    try {
      onStarted(await api.startCleanUp(sourceId, asked));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <>
      <CleanUpAsk instructions={instructions} asked={priced.asked} offer={priced.offer} busy={busy} onChange={setInstructions} onStart={() => void start()} onClose={onClose} />
      {error && <p className="error-text" role="alert">{error}</p>}
    </>
  );
}

/**
 * The old copy's changes, offered to the new copy: which still fit, which don't and why. **Make it** makes the ones that
 * fit; **Leave them** lets them go. No model is called.
 */
export function ReplayOfferView({ replay, busy, onMake, onLeave }: { replay: ReplayOffer; busy: boolean; onMake: () => void; onLeave: () => void }) {
  const fits = replay.outcomes.filter((o) => o.refused === null);
  const misfits = replay.outcomes.filter((o) => o.refused !== null);
  return (
    <section className="panel copy-changes-list" aria-label="The old copy's changes">
      <strong>Your old copy had {changesWord(replay.changes)}</strong>
      <p className="hint">
        {replay.fitChanges ? `Make the ${changesWord(replay.fitChanges)} again that still fit this copy?` : "None of them fit this copy."} No model call.
      </p>
      {fits.length > 0 && (
        <>
          <span className="hint">Edits that fit:</span>
          <ChangeLines lines={fits.map((o) => o.line)} />
        </>
      )}
      {misfits.length > 0 && (
        <div className="fix-refused">
          <span className="hint">Edits that don't fit:</span>
          <ul>
            {misfits.map((o, i) => <li key={i}>{o.line}: {o.refused}</li>)}
          </ul>
        </div>
      )}
      <div className="row-end">
        <button type="button" className="btn ghost small" disabled={busy} onClick={onLeave}>{replay.fitChanges ? "Leave them" : "Close"}</button>
        {replay.fitChanges > 0 && <button type="button" className="btn small" disabled={busy} onClick={onMake}>{busy ? "Making it…" : "Make it"}</button>}
      </div>
    </section>
  );
}
