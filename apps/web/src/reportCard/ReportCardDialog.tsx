import type { ReportCard } from "../api.ts";
import { InlineText } from "../MathText.tsx";
import { Modal } from "../Modal.tsx";
import { effortText, keepPractising, levelText, objectivesText, passedByText, scoreText, wentWellText } from "./cardText.ts";

/**
 * A milestone's report card (GI6): how it was passed, each concept as it stood then, the checkpoint's result, mix-ups,
 * the effort, what went well and what to keep practising. Read from what was recorded: no model is called.
 */
export function ReportCardDialog({ card, current, onClose }: { card: ReportCard; current: boolean; onClose: () => void }) {
  const wentWell = wentWellText(card);
  const practise = keepPractising(card);
  return (
    <Modal title={`Report card: ${card.milestoneTitle}`} onClose={onClose}>
      <div className="report-card">
        <p className="muted">
          {card.learnerName ? `${card.learnerName} · ` : ""}
          {card.goalStatement}
        </p>
        <p>{passedByText(card)}</p>
        {!current && <p className="hint">From before the roadmap changed: the milestone has to be passed again.</p>}

        <table className="md-table report-concepts">
          <thead>
            <tr>
              <th scope="col">Concept</th>
              <th scope="col">Level</th>
              <th scope="col">Score</th>
              <th scope="col">Objectives</th>
            </tr>
          </thead>
          <tbody>
            {card.concepts.map((c) => (
              <tr key={c.id}>
                <th scope="row"><InlineText text={c.title} /></th>
                <td>{levelText(c)}</td>
                <td>{scoreText(c)}</td>
                <td>{objectivesText(c) ?? "—"}</td>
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
                  <InlineText text={m.question} /> <span className="hint">({m.concept})</span>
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
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
}

/** Mix-ups found on the way, fixed and still open, and the slips counted (GI4). */
function MixUps({ card }: { card: ReportCard }) {
  const fixed = card.concepts.flatMap((c) => c.mixUpsFixed.map((m) => ({ concept: c.title, m })));
  const open = card.concepts.flatMap((c) => c.mixUpsOpen.map((m) => ({ concept: c.title, m })));
  const slips = card.concepts.reduce((n, c) => n + c.slips, 0);
  if (!fixed.length && !open.length && !slips) return null;
  return (
    <section aria-label="Mix-ups">
      <h3>Mix-ups</h3>
      <ul>
        {fixed.map((x, i) => <li key={`f${i}`}>Fixed: <InlineText text={x.m} /> <span className="hint">({x.concept})</span></li>)}
        {open.map((x, i) => <li key={`o${i}`}>Still open: <InlineText text={x.m} /> <span className="hint">({x.concept})</span></li>)}
      </ul>
      {slips > 0 && <p className="hint">{slips} slip{slips === 1 ? "" : "s"} in the steps: slow down and check each step.</p>}
    </section>
  );
}
