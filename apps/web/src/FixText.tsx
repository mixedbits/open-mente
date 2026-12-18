import { useState } from "react";
import * as api from "./api.ts";
import type { CopyState, FixProposal, Snapshot, SnapshotBlock } from "./api.ts";

/**
 * **Fix the text** (RT2, D138): on a selection in a research space's copy, the learner may say what is wrong, and
 * the tutor proposes a change. It is shown as the selected text before and after, with what it takes out and what
 * the app refused; nothing changes until **Make it** (D135). **Undo** is offered after.
 */

const KIND_NAMES: Record<SnapshotBlock["type"], [string, string]> = {
  paragraph: ["paragraph", "paragraphs"],
  heading: ["heading", "headings"],
  item: ["list item", "list items"],
  quote: ["quote", "quotes"],
  code: ["block of code", "blocks of code"],
  figure: ["figure", "figures"],
  table: ["table", "tables"],
};

/** How many blocks of each kind, in words: "2 paragraphs and 1 table". */
export function blocksInWords(blocks: SnapshotBlock[]): string {
  const counts = new Map<SnapshotBlock["type"], number>();
  for (const b of blocks) counts.set(b.type, (counts.get(b.type) ?? 0) + 1);
  const parts = [...counts].map(([type, n]) => `${n} ${KIND_NAMES[type][n === 1 ? 0 : 1]}`);
  if (parts.length <= 1) return parts[0] ?? "nothing";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** What a proposal changes, in a line: "3 paragraphs become 1 paragraph and 1 table". */
export function changeSummary(proposal: Pick<FixProposal, "before" | "after">): string {
  const verb = proposal.before.length === 1 ? "becomes" : "become";
  return `${blocksInWords(proposal.before)} ${verb} ${blocksInWords(proposal.after)}`;
}

function BlockText({ block }: { block: SnapshotBlock }) {
  if (block.type === "table" || block.type === "code") return <pre className="fix-block">{block.text}</pre>;
  if (block.type === "heading") return <p className="fix-block"><strong>{block.text}</strong></p>;
  if (block.type === "quote") return <blockquote className="fix-block">{block.text}</blockquote>;
  if (block.type === "item") return <p className="fix-block">• {block.text}</p>;
  return <p className="fix-block">{block.text}</p>;
}

/** How many lines of what a proposal makes are listed before the rest are folded away (a request of the whole copy can make hundreds). */
const MADE_SHOWN = 8;

/** The proposal: the tutor's words, the change before and after, and what was refused. Make it only when there is something to make. */
export function FixProposalView({ proposal, busy, onMake, onClose }: { proposal: FixProposal; busy: boolean; onMake: () => void; onClose: () => void }) {
  const refused = proposal.outcomes.filter((o) => o.refused !== null);
  const made = proposal.outcomes.filter((o) => o.refused === null);
  const hasChange = proposal.ops.length > 0;
  // A change asked for in the conversation (RT3) comes as its changed passages; one on a selection as the selection.
  const parts = proposal.parts ?? [{ before: proposal.before, after: proposal.after }];
  const folded = made.slice(MADE_SHOWN);
  const authorText = proposal.authorText ?? [];
  return (
    <div className="fix-proposal">
      <p>{proposal.reason}</p>
      {hasChange && authorText.length > 0 && (
        <div className="fix-author-text" role="note">
          <strong>Takes out the author's own text:</strong>
          <ul>{authorText.map((text, i) => <li key={i}>{text}</li>)}</ul>
        </div>
      )}
      {hasChange && (
        <>
          <strong>A change for your copy</strong>
          <p className="hint">{proposal.summary || changeSummary(proposal)}{proposal.scope ? `, asked of ${proposal.scope}` : ""}.</p>
          {proposal.missed && <p className="hint" role="status">{proposal.missed}</p>}
          <ul className="fix-lines">
            {made.slice(0, MADE_SHOWN).map((o, i) => <li key={i}>{o.line}</li>)}
            {folded.length > 0 && (
              <li>
                <details>
                  <summary>{folded.length === 1 ? "1 more" : `${folded.length} more`}</summary>
                  <ul>{folded.map((o, i) => <li key={i}>{o.line}</li>)}</ul>
                </details>
              </li>
            )}
          </ul>
          {parts.map((part, k) => (
            <div key={k} className="fix-compare">
              <section aria-label="Before">
                <span className="hint">Before</span>
                {part.before.map((b, i) => <BlockText key={i} block={b} />)}
              </section>
              <section aria-label="After">
                <span className="hint">After</span>
                {part.after.map((b, i) => <BlockText key={i} block={b} />)}
                {part.after.length === 0 && <p className="fix-block hint">(taken out)</p>}
              </section>
            </div>
          ))}
          {proposal.taken.length > 0 && (
            <p className="hint">Taken out: {proposal.taken.map((t) => `“${t}”`).join(", ")}</p>
          )}
        </>
      )}
      {!hasChange && proposal.missed && <p className="hint" role="status">{proposal.missed}</p>}
      {refused.length > 0 && (
        <div className="fix-refused">
          <span className="hint">Not made, as they would change what the author wrote or couldn't be read:</span>
          <ul>
            {refused.map((o, i) => <li key={i}>{o.line}: {o.refused}</li>)}
          </ul>
        </div>
      )}
      <div className="highlight-note-foot">
        <span />
        <span className="row-end">
          <button type="button" className="btn ghost small" onClick={onClose}>{hasChange ? "Not now" : "Close"}</button>
          {hasChange && <button type="button" className="btn small" disabled={busy} onClick={onMake}>{busy ? "Making it…" : "Make it"}</button>}
        </span>
      </div>
    </div>
  );
}

/** The copy's changes, in a line, with Undo for the last and, with `onList`, a way to their list (RT3). Nothing when there are none. */
export function ChangesLine({ changes, busy, onUndo, onList }: { changes: CopyState["changes"]; busy: boolean; onUndo: () => void; onList?: () => void }) {
  if (!changes.length) return null;
  const last = changes[changes.length - 1]!;
  return (
    <span className="copy-changes" title={last.lines.join("\n")}>
      {" "}{changes.length === 1 ? "1 change" : `${changes.length} changes`} made to it.{" "}
      <button type="button" className="link" disabled={busy} onClick={onUndo}>{busy ? "Undoing…" : "Undo"}</button>
      {onList && (
        <>
          {" · "}
          <button type="button" className="link" onClick={onList}>See them</button>
        </>
      )}
    </span>
  );
}

/**
 * The dialog by the selection: what is wrong (optional), then the tutor's proposal. `cost`: what asking costs.
 * `onMade`: the copy as changed, and its changes with its version.
 */
export function FixText({
  sourceId,
  range,
  quote,
  at,
  cost,
  costTitle,
  onMade,
  onCancel,
}: {
  sourceId: number;
  range: { from: number; to: number };
  quote: string;
  at: { x: number; top: number; bottom: number };
  cost: string | null;
  costTitle: string;
  onMade: (snapshot: Snapshot, state: CopyState) => void;
  onCancel: () => void;
}) {
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<FixProposal | null>(null);

  async function propose() {
    setBusy(true);
    setError(null);
    try {
      setProposal(await api.proposeFix(sourceId, range.from, range.to, problem));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function make() {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    try {
      const made = await api.makeCopyChange(sourceId, proposal);
      onMade(made.snapshot, made);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const WIDTH = proposal ? 620 : 400;
  const top = Math.max(8, Math.min(at.bottom + 8, window.innerHeight - 320));
  return (
    <div
      className="highlight-note fix-text panel"
      role="dialog"
      aria-label="Fix the text"
      style={{ left: Math.max(8, Math.min(at.x - WIDTH / 2, window.innerWidth - WIDTH - 8)), top, width: Math.min(WIDTH, window.innerWidth - 16), maxHeight: window.innerHeight - top - 8 }}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      {proposal ? (
        <FixProposalView proposal={proposal} busy={busy} onMake={() => void make()} onClose={onCancel} />
      ) : (
        <>
          <figure className="quote-card">
            <blockquote>{quote}</blockquote>
          </figure>
          <label>
            What's wrong? <span className="hint">(optional)</span>
            <textarea value={problem} maxLength={600} rows={2} placeholder="The table came out as lines of numbers" onChange={(e) => setProblem(e.target.value)} />
          </label>
          <p className="hint">The tutor proposes a change to your copy; nothing changes until you say so. The original stays as it is.</p>
          <div className="highlight-note-foot">
            <span />
            <span className="row-end">
              <button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button>
              <button type="button" className="btn small" disabled={busy} onClick={() => void propose()}>
                {busy ? "Asking the tutor…" : "Propose a fix"}
                {cost && !busy && <span className="ask-cost" title={costTitle}>{cost}</span>}
              </button>
            </span>
          </div>
        </>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}
