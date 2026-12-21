import type { Estimate, PracticeItem, SessionStep, SessionView } from "../api.ts";
import { costText } from "../CostEstimate.tsx";
import { checksAnswered, laterStep, practiceTried, STEP_LABEL, STEP_ORDER } from "./steps.ts";

/** What a step's link says on hover: back to a step already reached, or on to Practice, whose problems are made on getting there. */
function stepLinkTitle(s: SessionStep, furthest: number, session: SessionView | null, practiceCost: Estimate | undefined): string {
  if (STEP_ORDER.indexOf(s) <= furthest) return `Back to ${stepLabel(s, session)}`;
  if (!session?.practicePending) return `Go to ${stepLabel(s, session)}`;
  let cost = "";
  if (practiceCost) cost = ` (${costText(practiceCost)})`;
  return `Go to ${stepLabel(s, session)}: your problems are made now${cost}`;
}

/** A step's name: a guided lesson's learn step is its reading (GU1b). */
export function stepLabel(s: SessionStep, session: SessionView | null): string {
  return s === "learn" && session?.lesson?.guided ? "Reading" : STEP_LABEL[s];
}

function stepClass(current: boolean, done: boolean): string {
  if (current) return "current";
  if (done) return "done";
  return "";
}

/** The lesson's steps across the top: where the learner is, what is done, and a way back to each step reached. */
export function SessionSteps({ steps, step, reached, active, session, items, reviewItems, practiceCost, onGo }: {
  steps: SessionStep[];
  step: SessionStep;
  /** The furthest step reached. */
  reached: SessionStep | null;
  /** The session is under way: its steps can be gone to. */
  active: boolean;
  session: SessionView | null;
  items: PracticeItem[];
  reviewItems: PracticeItem[];
  /** What making the practice problems takes. */
  practiceCost: Estimate | undefined;
  onGo: (step: SessionStep) => void;
}) {
  return (
    <ol className="stepper session-steps">
      {steps.map((s) => {
        // Steps before the furthest reached are done (✓); every step up to it can be revisited while the
        // session is active. Warm-up is left out: its cards are rated once, and it isn't a step to return to.
        const furthest = STEP_ORDER.indexOf(laterStep(reached, step));
        // Check and Practice are ticked only once finished. Gone past unfinished, they keep their number.
        const passed = s !== step && STEP_ORDER.indexOf(s) < furthest;
        let done = passed;
        if (s === "check") done = passed && checksAnswered(session);
        if (s === "practice") done = passed && practiceTried(session, items, reviewItems);
        // Practice can be gone to ahead of time: its problems are made on getting there (PD1).
        const visited = s !== step && s !== "warmup" && (STEP_ORDER.indexOf(s) <= furthest || s === "practice");
        const label = (
          <>
            <span className="n">{done ? "✓" : steps.indexOf(s) + 1}</span>
            <span>{stepLabel(s, session)}</span>
          </>
        );
        return (
          <li key={s} className={stepClass(s === step, done)} {...(s === step ? { "aria-current": "step" as const } : {})}>
            {visited && active ? (
              <button type="button" className="step-link" onClick={() => onGo(s)} title={stepLinkTitle(s, furthest, session, practiceCost)}>
                {label}
              </button>
            ) : (
              label
            )}
          </li>
        );
      })}
    </ol>
  );
}
