import type { ReplayOffer } from "./api.ts";
import { ChangeLines } from "./CopyChanges.tsx";

/**
 * A new copy is offered the old copy's changes that still fit (RT4). A clean-up is asked of the research tutor in its
 * conversation, and made there (RT5, RT6).
 */

const changesWord = (n: number) => (n === 1 ? "1 change" : `${n} changes`);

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
