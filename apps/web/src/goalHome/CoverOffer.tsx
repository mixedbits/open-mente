import { useEffect, useState } from "react";
import * as api from "../api.ts";
import type { GoalSummary } from "../api.ts";
import { CostHint } from "../CostEstimate.tsx";

/**
 * Using a goal the learner already has for a topic (D96), instead of a roadmap made for it: the offer on the
 * topic's own goal while it has no roadmap, and undoing it from the topic's row.
 */
export function useTopicCover(summary: GoalSummary, onChanged: () => void, onOpenGoal: (slug: string) => void, setRowError: (error: { id: string; message: string } | null) => void) {
  const { goal, concepts } = summary;
  // A topic's own goal with no roadmap yet: use a goal the learner already has for the topic instead (D96).
  const [covering, setCovering] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [allFits, setAllFits] = useState(false);
  // What asking the tutor to judge them costs, read when the offer is up.
  const [fitCheck, setFitCheck] = useState<{ estimate: api.Estimate | null; model: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const offering = concepts.length === 0 && !!goal.parentConceptId && (summary.fits?.length ?? 0) > 0;
  useEffect(() => {
    if (!offering || !goal.parentConceptId) return;
    let current = true;
    api.topicFitCheck(goal.parentConceptId).then((c) => current && setFitCheck(c), () => {});
    return () => {
      current = false;
    };
  }, [offering, goal.parentConceptId]);
  async function askTutorFit() {
    if (!goal.parentConceptId) return;
    setChecking(true);
    setCoverError(null);
    try {
      await api.checkTopicFit(goal.parentConceptId);
      setAllFits(false);
      onChanged();
    } catch (e) {
      setCoverError((e as Error).message);
    } finally {
      setChecking(false);
    }
  }
  async function cover(slug: string) {
    if (!goal.parentConceptId) return;
    setCovering(slug);
    setCoverError(null);
    try {
      // This page's goal was made for the topic and goes: the goal the topic is in is where to be next.
      const parent = await api.coverTopic(goal.parentConceptId, slug);
      onOpenGoal(parent.goal.slug);
    } catch (e) {
      setCoverError((e as Error).message);
      setCovering(null);
    }
  }
  async function ownRoadmap(id: string) {
    setRowError(null);
    try {
      await api.uncoverTopic(id);
      onChanged();
    } catch (e) {
      setRowError({ id, message: (e as Error).message });
    }
  }
  return { covering, coverError, allFits, setAllFits, fitCheck, checking, askTutorFit, cover, ownRoadmap };
}

type Offer = ReturnType<typeof useTopicCover>;

function coverOfferTitle(summary: GoalSummary): string {
  const fits = summary.fits!;
  if (fits.some((f) => (f.tutor ? f.tutor.fit === "yes" : f.fit))) return "You already have a goal for this";
  if (fits.some((f) => f.fit)) return "A goal of yours covers part of this";
  if (summary.fitsJudged) return "None of your goals covers this topic";
  return "Already studying this in another goal?";
}

/** The goals listed: those that fit, until the others are asked for; all of them when none fits. */
function offeredGoals(fits: api.CoverCandidate[], allFits: boolean): api.CoverCandidate[] {
  if (fits.some((f) => f.fit) && !allFits) return fits.filter((f) => f.fit);
  return fits;
}

function CoverChoice({ f, offer }: { f: api.CoverCandidate; offer: Offer }) {
  const { covering, cover } = offer;
  return (
    <li>
      <span>
        <strong>{f.statement}</strong>
        <span className="hint"> {f.mastered} of {f.total} concepts proficient or mastered{f.fit && !f.tutor ? " · looks like the same subject" : ""}</span>
        {/* Why: what in that goal is about this topic. */}
        {f.tutor ? (
          <span className="hint cover-why">
            <strong>{f.tutor.fit === "yes" ? "Your tutor: a fit." : f.tutor.fit === "partly" ? "Your tutor: fits in part." : "Your tutor: not a fit."}</strong> {f.tutor.why}
          </span>
        ) : (
          f.matches.length > 0 && <span className="hint cover-why">It teaches: {f.matches.join("; ")}</span>
        )}
      </span>
      <button type="button" className={f.fit ? "btn small" : "btn secondary small"} disabled={covering !== null} onClick={() => void cover(f.slug)}>
        {covering === f.slug ? "Linking…" : "Use this goal"}
      </button>
    </li>
  );
}

export function CoverOffer({ summary, offer }: { summary: GoalSummary; offer: Offer }) {
  const { covering, coverError, allFits, setAllFits, fitCheck, checking, askTutorFit } = offer;
  return (
    <div className="panel cover-offer">
      <div>
        <h2>{coverOfferTitle(summary)}</h2>
        <p className="muted">
          Use a goal you already have for this topic instead of building a new roadmap. It is studied there, as its own goal, and counts here when its roadmap is done. One goal can
          cover topics in several goals.
        </p>
      </div>
      <ul className="cover-list">
        {offeredGoals(summary.fits!, allFits).map((f) => (
          <CoverChoice key={f.slug} f={f} offer={offer} />
        ))}
      </ul>
      {summary.fits!.some((f) => f.fit) && summary.fits!.some((f) => !f.fit) && !allFits && (
        <button type="button" className="link" onClick={() => setAllFits(true)}>Show my other goals…</button>
      )}
      {/* The tutor's own look: the goals' names first, then the content of those that could match. */}
      {fitCheck && (
        <div className="cover-check">
          <button type="button" className="btn secondary small" disabled={checking || covering !== null} onClick={() => void askTutorFit()}>
            {checking ? "Your tutor is reading your goals…" : summary.fitsJudged ? "Ask your tutor again" : "Ask your tutor which fits"}
          </button>
          {fitCheck.estimate && <CostHint estimate={fitCheck.estimate} />}
          <span className="hint">{summary.fitsJudged ? "Checked by your tutor." : "So far this goes by the words in their names and concepts."}</span>
        </div>
      )}
      {coverError && <p className="error-text" role="alert">{coverError}</p>}
    </div>
  );
}
