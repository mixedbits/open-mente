import type { ReactNode, RefObject } from "react";
import type { Band, Estimate, SessionSource, SessionView } from "../api.ts";
import { ActionCost } from "../CostEstimate.tsx";
import { MathText } from "../MathText.tsx";
import { ExamplesAfterReading } from "./LessonView.tsx";

type Lesson = NonNullable<SessionView["lesson"]>;

/**
 * A guided lesson's readings (RL1a), each once: its assigned reading first, then its other resources, in order; those
 * with a copy: of text, or a scan, shown as its pages (its frame and check were written from their pictures where a
 * model of the tutor's sees them, GU3c).
 */
export function lessonReadings(session: SessionView): SessionSource[] {
  const all = [...(session.reading ? [session.reading] : []), ...(session.sources ?? [])];
  return all.filter((s, i) => s.copy && all.findIndex((x) => x.id === s.id) === i);
}

/**
 * A guided lesson's learn step (GU1b, D169): what it is for and what to read, the readings (one after another, as
 * tabs), the one open shown as a research space shows it with the tutor beside it, the worked examples after it (GU4),
 * and **I've read it**, which opens the check written from them. Reading alone records nothing.
 */
export function guidedStep({ lesson, readings, open, reading, practiceNext, practiceCost, onPick, onNext, phoneButton = null, otherWay = null, held = false, band = null, lessonText }: {
  lesson: Lesson;
  readings: SessionSource[];
  /** The reading shown. */
  open: number;
  reading: ReactNode;
  practiceNext: boolean | undefined;
  practiceCost: Estimate | undefined;
  onPick: (source: SessionSource) => void;
  onNext: () => void;
  /** Answer on my phone, where the tutor can be shown a photo of work on paper (PT1). */
  phoneButton?: ReactNode;
  /** Write me a lesson (GU4), instead of the reading. */
  otherWay?: ReactNode;
  /** A lesson is being written in its place: its check waits. */
  held?: boolean;
  band?: Band | null;
  /** The worked examples' text: where notes are marked, as in a written lesson. */
  lessonText?: RefObject<HTMLDivElement | null>;
}) {
  const examples = lesson.workedExamples ?? [];
  return (
    <>
      <div className="panel guided-head">
        {(lesson.objectives ?? []).length > 0 && (
          <ul className="objectives">
            {lesson.objectives!.map((o) => (
              <li key={o}>
                <MathText text={o} />
              </li>
            ))}
          </ul>
        )}
        <MathText text={lesson.intro} />
        {readings.length > 1 && (
          <div className="segmented guided-readings" role="tablist" aria-label="This lesson's readings">
            {readings.map((s, i) => (
              <button key={s.id} type="button" role="tab" aria-selected={s.id === open} className={s.id === open ? "active" : ""} onClick={() => s.id !== open && onPick(s)}>
                {i + 1}. {s.title}
                {s.locator ? ` (${s.locator})` : ""}
              </button>
            ))}
          </div>
        )}
        <div className="guided-more">
          {/* (A long reading puts them, and its check, far down the page.) */}
          <button type="button" className="btn ghost small" onClick={() => document.getElementById("after-reading")?.scrollIntoView({ block: "start" })}>{examples.length > 0 ? "Worked examples and check ↓" : "To the check ↓"}</button>
          {otherWay}
        </div>
      </div>
      {reading}
      <div id="after-reading" />
      {examples.length > 0 && (
        <div ref={lessonText}>
          <ExamplesAfterReading examples={examples} band={band} />
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" disabled={held} onClick={onNext}>I've read it, check me</button>
        {practiceNext && <ActionCost estimate={practiceCost} />}
        {phoneButton && <span className="row-end">{phoneButton}</span>}
      </div>
    </>
  );
}
