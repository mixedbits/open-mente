import { useState } from "react";
import * as api from "../api.ts";
import type { ReportCard, StoredReportCard } from "../api.ts";
import { InlineText } from "../MathText.tsx";
import { Modal } from "../Modal.tsx";
import { ConceptHistoryChart } from "../practice/ConceptHistory.tsx";
import { printBlocks } from "./cardPrint.ts";
import { COLUMNS_KEY, EARLIER_CARD, effortText, hasObjectives, keepPractising, levelText, levelWhy, mixUps, objectivesText, passedByText, questionLine, scoreText, slipsText, wentWellText } from "./cardText.ts";

/**
 * A milestone's report card (GI6): how it was passed, each concept as it stood then (its level, why, and its recent
 * answers), the checkpoint's result, mix-ups, the effort, what went well, what to keep practising, and how each concept
 * got there (its history, GI5). Read from what was recorded: no model is called.
 */
export function ReportCardDialog({ slug, stored, onClose }: { slug: string; stored: StoredReportCard; onClose: () => void }) {
  const { card, current } = stored;
  const wentWell = wentWellText(card);
  const practise = keepPractising(card);
  const objectives = hasObjectives(card);
  return (
    <Modal title={`Report card: ${card.milestoneTitle}`} onClose={onClose}>
      <div className="report-card">
        <p className="muted">
          {card.learnerName ? `${card.learnerName} · ` : ""}
          {card.goalStatement}
        </p>
        <p>{passedByText(card)}</p>
        {!current && <p className="hint">{EARLIER_CARD}</p>}

        <p className="hint">{COLUMNS_KEY}</p>
        <table className="md-table report-concepts">
          <thead>
            <tr>
              <th scope="col">Concept</th>
              <th scope="col">Level</th>
              <th scope="col">Recent answers</th>
              {objectives && <th scope="col">Objectives</th>}
            </tr>
          </thead>
          <tbody>
            {card.concepts.map((c) => (
              <tr key={c.id}>
                <th scope="row"><InlineText text={c.title} /></th>
                <td>
                  <strong>{levelText(c)}</strong>
                  <span className="hint level-why">{levelWhy(c)}</span>
                </td>
                <td>{scoreText(c)}</td>
                {objectives && <td>{objectivesText(c) ?? "—"}</td>}
              </tr>
            ))}
          </tbody>
        </table>

        {card.checkpoint && card.checkpoint.missed.length > 0 && (
          <section aria-label="Missed on the checkpoint">
            <h3>Missed on the checkpoint</h3>
            <ul>
              {card.checkpoint.missed.map((m, i) => (
                <li key={i}>
                  <InlineText text={questionLine(m.question)} /> <span className="hint">({m.concept})</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <MixUps card={card} />

        <p><strong>Effort:</strong> {effortText(card)}.</p>
        {wentWell && <p><strong>Went well:</strong> <InlineText text={wentWell} /></p>}
        {practise.length > 0 && (
          <section aria-label="Keep practising">
            <h3>Keep practising</h3>
            <ul>
              {practise.map((p) => (
                <li key={p.title}>
                  <strong><InlineText text={p.title} /></strong>: {p.text}
                </li>
              ))}
            </ul>
          </section>
        )}
        <Histories card={card} />
        <PdfActions slug={slug} stored={stored} onClose={onClose} />
      </div>
    </Modal>
  );
}

/** How each concept got to its level: its score over time up to the pass, with the moments its level changed (GI5). */
function Histories({ card }: { card: ReportCard }) {
  const shown = card.concepts.filter((c) => (c.history?.points.length ?? 0) >= 2);
  if (!shown.length) return null;
  return (
    <section aria-label="How each concept got here">
      <h3>How each concept got here</h3>
      {shown.map((c) => (
        <div key={c.id} className="report-history">
          <h4><InlineText text={c.title} /></h4>
          <ConceptHistoryChart history={c.history} />
        </div>
      ))}
    </section>
  );
}

/** Mix-ups found on the way, fixed and still open, and the slips counted (GI4). */
function MixUps({ card }: { card: ReportCard }) {
  const { fixed, open, slips } = mixUps(card);
  if (!fixed.length && !open.length && !slips) return null;
  return (
    <section aria-label="Mix-ups">
      <h3>Mix-ups</h3>
      <ul>
        {fixed.map((x, i) => <li key={`f${i}`}>Fixed: <InlineText text={x.text} /> <span className="hint">({x.concept})</span></li>)}
        {open.map((x, i) => <li key={`o${i}`}>Still open: <InlineText text={x.text} /> <span className="hint">({x.concept})</span></li>)}
      </ul>
      {slips > 0 && <p className="hint">{slipsText(slips)}</p>}
    </section>
  );
}

/**
 * Close, and the card as a PDF, laid out as worksheets are (GI6b): saved in the goal's folder, and that folder shown,
 * where it was saved said under the buttons. No model is called, so there is no cost to show.
 */
function PdfActions({ slug, stored, onClose }: { slug: string; stored: StoredReportCard; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ file: string; folder: string; shown: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      setSaved(await api.saveReportCardPdf(slug, stored, printBlocks(stored)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>Close</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={() => void save()}>{busy ? "Making the PDF…" : "Download PDF"}</button>
      </div>
      {/* Always there, so a screen reader hears when it says the file was saved. */}
      <p className="hint report-card-saved" role="status">
        {saved && (
          <>
            Saved as <code>{saved.file}</code> in <code>{saved.folder}</code>{saved.shown ? ", now open in your file manager" : ""}.
          </>
        )}
      </p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </>
  );
}
