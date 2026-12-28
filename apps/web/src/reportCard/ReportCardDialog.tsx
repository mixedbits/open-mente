import { useState } from "react";
import * as api from "../api.ts";
import type { ReportCard, StoredReportCard } from "../api.ts";
import { InlineText } from "../MathText.tsx";
import { Modal } from "../Modal.tsx";
import { ConceptHistoryChart } from "../practice/ConceptHistory.tsx";
import { printBlocks } from "./cardPrint.ts";
import { EARLIER_CARD, effortText, hasObjectives, mixUps, objectivesText, passedByText, questionLine, slipsText, tutorComment, TUTOR_COMMENT_NOTE } from "./cardText.ts";
import { CARD_RATING_MEANS, cardCounts, cardRating, directionOf, directionText, dotsOf, LEGEND, nextText, RATING_NAME, ratingOf, trendOf, warningOf } from "./rating.ts";

/**
 * A milestone's report card (GI6): its rating in a word, a warning for what was under 80%, each concept's rating, the
 * way its score was heading and what moves it up next (GI6f); then the checkpoint's missed questions, mix-ups, the
 * effort and how each concept got there (its history, GI5). Read from what was recorded: no model is called.
 * `review`: from the roadmap, which concepts can be practiced there and how to open one's practice. `lessons`: from
 * the roadmap, each concept's latest finished lesson and how to open it, so a concept's name links to its lesson.
 */
export interface Review {
  can: (conceptId: string) => boolean;
  open: (conceptId: string) => void;
}

export interface Lessons {
  /** The concept's latest finished lesson, by its session id; undefined with none. */
  of: (conceptId: string) => string | undefined;
  open: (sessionId: string) => void;
}

/** A concept's name, a link to its latest lesson when it has one and lessons can be opened from here. */
function ConceptName({ id, title, lessons }: { id: string | undefined; title: string; lessons: Lessons | undefined }) {
  const session = id === undefined ? undefined : lessons?.of(id);
  if (!lessons || !session) return <InlineText text={title} />;
  return (
    <button type="button" className="link concept-lesson" title="Read its latest lesson" aria-label={`${title}: read its latest lesson`} onClick={() => lessons.open(session)}>
      <InlineText text={title} />
    </button>
  );
}

export function ReportCardDialog({ slug, stored: given, onClose, review, lessons, onRecalibrated }: { slug: string; stored: StoredReportCard; onClose: () => void; review?: Review; lessons?: Lessons; /** The card was built again (Recalibrate): the page keeps the new one. */ onRecalibrated?: (stored: StoredReportCard) => void }) {
  // Recalibrate replaces the card shown.
  const [stored, setStored] = useState(given);
  const { card, current } = stored;
  const objectives = hasObjectives(card);
  // A missed question names its concept by title: linked only when one concept has that title.
  const titled = card.concepts.filter((c, _, all) => all.filter((o) => o.title === c.title).length === 1);
  const idByTitle = new Map(titled.map((c) => [c.title, c.id]));
  const rating = cardRating(card);
  const warnings = card.concepts.flatMap((c) => {
    const warning = warningOf(c, card.passedAt);
    return warning ? [{ c, ...warning }] : [];
  });
  return (
    <Modal title={`Report card: ${card.milestoneTitle}`} onClose={onClose}>
      <div className="report-card">
        <p className="muted">
          {card.learnerName ? `${card.learnerName} · ` : ""}
          {card.goalStatement}
        </p>
        <div className={`card-rating ${rating.toLowerCase()}`}>
          <strong className="card-rating-word">{rating}</strong>
          <span>{CARD_RATING_MEANS[rating]}</span>
          <span className="hint card-counts">{cardCounts(card)}</span>
        </div>
        <p className="hint">{passedByText(card)}</p>
        {!current && <p className="hint">{EARLIER_CARD}</p>}
        {current && (
          <Recalibrate
            slug={slug}
            stored={stored}
            onDone={(fresh) => {
              setStored(fresh);
              onRecalibrated?.(fresh);
            }}
          />
        )}

        {warnings.length > 0 && (
          <div className="slip-warning" role="note" aria-label="Needs attention">
            {warnings.map(({ c, trend, text }) => (
              <p key={c.id}>
                <strong>{trend === "slipping" ? "⚠" : "↗"} <InlineText text={c.title} /> is {trend}:</strong> {text}
                {current && review?.can(c.id) && (
                  <>
                    {" "}
                    <button type="button" className="link" onClick={() => review.open(c.id)}>Review it now</button>
                  </>
                )}
              </p>
            ))}
          </div>
        )}

        <table className="md-table report-concepts">
          <thead>
            <tr>
              <th scope="col">Concept</th>
              <th scope="col">Rating</th>
              <th scope="col">Direction</th>
              <th scope="col">Next</th>
              {objectives && <th scope="col">Objectives</th>}
            </tr>
          </thead>
          <tbody>
            {card.concepts.map((c) => {
              const trend = trendOf(c, card.passedAt);
              return (
              <tr key={c.id} className={trend ?? undefined}>
                <th scope="row"><ConceptName id={c.id} title={c.title} lessons={lessons} /></th>
                <td className="rating">
                  <span className={`dots ${ratingOf(c)}`} aria-hidden="true">{dotsOf(c)}</span> {RATING_NAME[ratingOf(c)]}
                  {trend && <span className="slip-tag">{trend}</span>}
                </td>
                <td className={`direction ${directionOf(c, card.passedAt)?.way ?? ""}`}>{directionText(c, card.passedAt)}</td>
                <td>{nextText(c, card.passedAt)}</td>
                {objectives && <td>{objectivesText(c) ?? "—"}</td>}
              </tr>
              );
            })}
          </tbody>
        </table>
        <p className="hint">{LEGEND}</p>

        {card.checkpoint && card.checkpoint.missed.length > 0 && (
          <section aria-label="Missed on the checkpoint">
            <h3>Missed on the checkpoint</h3>
            <ul>
              {card.checkpoint.missed.map((m, i) => (
                <li key={i}>
                  <InlineText text={questionLine(m.question)} /> <span className="hint">(<ConceptName id={idByTitle.get(m.concept)} title={m.concept} lessons={lessons} />)</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <MixUps card={card} />

        <p><strong>Effort:</strong> {effortText(card)}.</p>
        <TutorComment card={card} />
        <Histories card={card} />
        <PdfActions slug={slug} stored={stored} onClose={onClose} />
      </div>
    </Modal>
  );
}

/** The tutor's comment (GI6c): a line on what went well and a line on what to practice, from the card as kept; no model call. */
function TutorComment({ card }: { card: ReportCard }) {
  const { wentWell, practice } = tutorComment(card);
  return (
    <section aria-label="Tutor's comment">
      <h3>Tutor's comment</h3>
      <p><strong>What went well:</strong> <InlineText text={wentWell} /></p>
      <p><strong>What to practice:</strong> <InlineText text={practice} /></p>
      <p className="hint">{TUTOR_COMMENT_NOTE}</p>
    </section>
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

/** What Recalibrate does, by its button. */
export const RECALIBRATE_HINT = "Builds this card again under the current grading, from the work done by the day it was passed. Free: no model is called.";

/**
 * Recalibrate (the current card only): the card built again under today's grading, from the work recorded by its pass,
 * so one kept under older rules reads as they now are. An earlier card is about a milestone since changed, and isn't.
 */
function Recalibrate({ slug, stored, onDone }: { slug: string; stored: StoredReportCard; onDone: (fresh: StoredReportCard) => void }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  async function recalibrate() {
    setBusy(true);
    setSaid(null);
    try {
      onDone(await api.recalibrateReportCard(slug, stored));
      setSaid({ ok: true, text: "Recalibrated under the current grading." });
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <p className="report-card-recalibrate">
      <button type="button" className="btn ghost small" disabled={busy} title={RECALIBRATE_HINT} onClick={() => void recalibrate()}>{busy ? "Recalibrating…" : "Recalibrate"}</button>
      <span className={said && !said.ok ? "error-text" : "hint"} role="status">{said ? said.text : RECALIBRATE_HINT}</span>
    </p>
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
