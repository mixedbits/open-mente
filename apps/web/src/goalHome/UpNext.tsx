import type { ConceptView, GoalEstimate } from "../api.ts";
import { CostHint } from "../CostEstimate.tsx";
import { useFetchingReadings } from "../courseDownload.ts";
import { LengthChoice } from "../LengthChoice.tsx";
import type { useBigTopic } from "./conceptChanges.ts";
import { standing } from "./conceptText.ts";

interface Props {
  /** What a session will teach next, if anything is open. */
  next: ConceptView | undefined;
  /** It is studied in another goal, and something still to be learned in this one needs it. */
  neededHere: boolean;
  lessonsDone: number;
  dueCards: number;
  estimate: GoalEstimate | null;
  topic: ReturnType<typeof useBigTopic>;
  focus: string;
  setFocus: (focus: string) => void;
  focusOpen: boolean;
  setFocusOpen: (open: boolean) => void;
  onOpenGoal: (slug: string) => void;
  onSession: (context?: string) => void;
  onChanged: () => void;
  /** Its lesson is built already, or under way: another length is asked for with Build it again. */
  built: boolean;
}

/** The example in the box for a lesson's focus: the same wherever a lesson is given one. */
export const FOCUS_PLACEHOLDER = "e.g. constrained optimization; I know single-variable calculus; use NumPy";

// Each of these draws the same "Up next" panel for one kind of next concept. They are plain functions, not
// components, so the panel stays the one element whichever of them drew it.

/** Next is a concept another goal teaches (D93). */
function studiedInAnotherGoal(next: ConceptView, sameAs: NonNullable<ConceptView["sameAs"]>, { neededHere, onOpenGoal }: Props) {
  return (
    <div className="panel next">
      <div>
        {/* Said for what it is here: something this goal's concepts need first (when any does), which another goal of the learner's teaches. */}
        <h2>{neededHere ? "Prerequisite" : "Up next"}: {next.title}</h2>
        <p className="muted">
          {neededHere ? "A prerequisite for this goal. You're" : "You're"} studying it in <strong>{sameAs.goalStatement}</strong>
          {sameAs.title !== next.title ? `, as "${sameAs.title}"` : ""}
          {next.mastery.estimate !== null ? `, where your work on it is at ${standing(next.mastery.estimate, false)}` : ""}. It counts here once it is proficient there.
        </p>
      </div>
      <div className="cta">
        <button type="button" className="btn" onClick={() => onOpenGoal(sameAs.goalSlug)}>Open that goal</button>
      </div>
    </div>
  );
}

/** Next is a topic with its own roadmap, or one a goal of its own covers. */
function topicWithItsRoadmap(next: ConceptView, subgoal: NonNullable<ConceptView["subgoal"]>, { onOpenGoal }: Props) {
  return (
    <div className="panel next">
      <div>
        <h2>Up next: {next.title}</h2>
        <p className="muted">
          {subgoal.shared ? <>This topic is covered by your goal <strong>{subgoal.statement}</strong></> : "This topic has its own roadmap"}{subgoal.planned ? ` (${subgoal.mastered} of ${subgoal.total} concepts proficient or mastered)` : ", which isn't planned yet"}. It's
          studied there, and counts here once that roadmap is done.
        </p>
      </div>
      <div className="cta">
        <button type="button" className="btn" onClick={() => onOpenGoal(subgoal.slug)}>{subgoal.shared ? "Open that goal" : subgoal.planned ? "Open its roadmap" : "Plan its roadmap"}</button>
      </div>
    </div>
  );
}

/** Next is a big topic: plan its roadmap, or study it as one concept. */
function bigTopic(next: ConceptView, { topic }: Props) {
  const { topicContext, setTopicContext, topicError, topicBusy, planTopic, asOneConcept } = topic;
  return (
    <div className="panel next">
      <div>
        <h2>Up next: {next.title}</h2>
        <p className="muted">
          This is a big topic: a whole subject in itself, too big for a few lessons. It gets its own roadmap, planned now that you've reached it,
          and counts here once that roadmap is done.
        </p>
        <label className="field focus-box">
          <span>What should it cover? <em>optional: your planner reads this</em></span>
          <textarea rows={2} value={topicContext} maxLength={1000} placeholder="e.g. what you already know, what you need it for, a book you're following" onChange={(e) => setTopicContext(e.target.value)} />
        </label>
        {topicError && <p className="error-text" role="alert">{topicError}</p>}
      </div>
      <div className="cta">
        <button type="button" className="btn" disabled={topicBusy} onClick={() => void planTopic(next.id)}>{topicBusy ? "Creating…" : "Plan this topic"}</button>
        <span className="hint">Its estimate shows on the next page.</span>
        <button type="button" className="link" disabled={topicBusy} onClick={() => void asOneConcept(next.id)}>Study it as one concept instead</button>
      </div>
    </div>
  );
}

/** Next is a concept of this goal: its lesson. */
function nextLesson(next: ConceptView, { lessonsDone, dueCards, estimate, focus, setFocus, focusOpen, setFocusOpen, onSession, onChanged, built }: Props, fetching: string | undefined) {
  return (
    <div className="panel next">
      <div>
        <h2>Up next: {next.title}</h2>
        <p className="muted">
          {next.lessons > 0 && next.mastery.estimate !== null
            ? `You've done ${next.lessons} lesson${next.lessons === 1 ? "" : "s"} on this, and your work on it so far is at ${standing(next.mastery.estimate, false)}. Until it is proficient the next lesson stays on it, as a new lesson that goes back over what was shaky.`
            : next.status === "in_progress" ? "Keep going where you left off." : "All of its prerequisites are proficient."}{" "}
          {/* What a lesson is, until the first one is done: after that it is known, and only adds to the card. */}
          {lessonsDone === 0 && "A lesson is a short warm-up, an explanation, a few questions in your own words, and practice."}
        </p>
        {focusOpen ? (
          <label className="field focus-box">
            <span>What should it focus on? <em>optional</em></span>
            <textarea rows={2} value={focus} maxLength={1000} placeholder={FOCUS_PLACEHOLDER} onChange={(e) => setFocus(e.target.value)} />
          </label>
        ) : (
          <button type="button" className="link" onClick={() => setFocusOpen(true)}>Add a focus for this lesson…</button>
        )}
        {next.autoLength && !built && (
          <p>
            <LengthChoice key={`${next.id}:${next.lessonLength ?? ""}`} conceptId={next.id} chosen={next.lessonLength ?? null} auto={next.autoLength} disabled={!!fetching} onChanged={onChanged} />
          </p>
        )}
      </div>
      <div className="cta">
        <button type="button" className="btn" disabled={!!fetching} onClick={() => onSession(focus)}>Start lesson</button>
        {fetching && <span className="hint" role="status">{fetching}</span>}
        {dueCards > 0 && <span className="hint">{dueCards} review{dueCards === 1 ? "" : "s"} due</span>}
        {estimate && <CostHint estimate={estimate.session} per="a lesson" />}
      </div>
    </div>
  );
}

export function UpNext(props: Props) {
  const { next } = props;
  // Its readings are being downloaded before the lesson is built (GU4).
  const fetching = useFetchingReadings();
  if (next?.sameAs) return studiedInAnotherGoal(next, next.sameAs, props);
  if (next?.subgoal) return topicWithItsRoadmap(next, next.subgoal, props);
  if (next?.big) return bigTopic(next, props);
  if (!next) return null;
  return nextLesson(next, props, fetching.get(next.id));
}
