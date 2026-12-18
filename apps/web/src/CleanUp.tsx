import type { ChangeOffer, ReplayOffer } from "./api.ts";
import { costText, modelsText } from "./CostEstimate.tsx";
import { ChangeLines } from "./CopyChanges.tsx";

/**
 * A clean-up of the copy (RT5, D138) is asked of the research tutor in its conversation ("clean up this copy", "tidy
 * this up", "clean section 2"), in one call, and its proposal is shown there with **Make it**. The copy's line keeps
 * **Clean up this copy** as a shortcut that asks it. A new copy is offered the old copy's changes that still fit (RT4).
 * Nothing changes until **Make it** (D135).
 */

/** The words the shortcut sends to the tutor's conversation. */
export const CLEAN_UP_THIS_COPY = "Clean up this copy";

const changesWord = (n: number) => (n === 1 ? "1 change" : `${n} changes`);

/** **Clean up this copy** in the copy's line, with its estimate: it asks the tutor, in its conversation. */
export function CleanUpShortcut({ offer, onAsk }: { offer: ChangeOffer | null; onAsk: () => void }) {
  const priced = offer && !offer.tooLong && offer.estimate ? offer.estimate : null;
  return (
    <span className="copy-clean-up">
      {" "}
      <button type="button" className="link" title="Asks the tutor to clean up how this copy was read; nothing changes until you say so" onClick={onAsk}>
        Clean up this copy
      </button>
      {priced && <span className="ask-cost" title={modelsText(priced)}>{costText(priced)}</span>}
    </span>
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
