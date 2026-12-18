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

/** **Clean up this copy** in the copy's line, with its estimate: it asks the tutor, in its conversation, in place of a proposal open there. */
export function CleanUpShortcut({ offer, onAsk }: { offer: ChangeOffer | null; onAsk: () => void }) {
  return (
    <span className="copy-clean-up">
      {" "}
      <button type="button" className="link" title="Asks the tutor to clean up how this copy was read, in its conversation (in place of a proposal open there); nothing changes until you say so" onClick={onAsk}>
        Clean up this copy
      </button>
      <ShortcutCost offer={offer} />
    </span>
  );
}

/** The shortcut's estimate, or why there is none: too long for one go, or not worked out. */
function ShortcutCost({ offer }: { offer: ChangeOffer | null }) {
  if (offer?.tooLong) return <span className="hint"> (too long at once: name a section in the tutor)</span>;
  if (!offer?.estimate) return <span className="hint"> (the estimate couldn't be worked out)</span>;
  return (
    <>
      {" "}
      <span className="ask-cost" title={modelsText(offer.estimate)}>{costText(offer.estimate)}</span>
    </>
  );
}

const CLEAN_UP_VERBS = new Set(["clean", "cleanup", "tidy"]);
/** Words that say nothing about what to clean: politeness, the copy itself, a section by its number. */
const SAYS_NOTHING_MORE = new Set([
  ...CLEAN_UP_VERBS,
  ...["please", "can", "could", "would", "will", "you", "now", "just", "also", "a", "bit", "for", "me"],
  ...["up", "this", "that", "the", "my", "it", "whole", "entire", "all", "of", "and", "here", "current"],
  ...["copy", "text", "document", "doc", "page", "article", "section", "sections", "part", "parts"],
]);
const NAMES_A_SECTION = new Set(["section", "sections", "part", "parts", "and"]);
const isNumber = (word: string) => /^\d{1,3}$/.test(word);

/**
 * A clean-up asked in general: a cleaning verb, and nothing more than the copy or a section by its number ("clean up
 * this copy", "tidy this up", "clean section 2"). The same rule as the gateway's (`space/clean-up.ts`), which sends it
 * with the fixed clean-up words; here it decides that sending it cleans up rather than asks. CleanUp.test.tsx checks
 * both give the same answers.
 */
export function isGeneralCleanUp(request: string): boolean {
  const words = request.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.some((w) => CLEAN_UP_VERBS.has(w))) return false;
  return words.every((w, i) => (isNumber(w) ? numbersASection(words, i) : SAYS_NOTHING_MORE.has(w)));
}

/** A number that is a section's ("section 2", "sections 2 and 3"), not a page's or anything else ("page 3" says what to clean). */
function numbersASection(words: string[], i: number): boolean {
  const before = words[i - 1];
  if (before === undefined) return false;
  return NAMES_A_SECTION.has(before) || isNumber(before);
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
