import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { MixUpGroup, PromptChoice, StandingState, TranscriptFact } from "./api.ts";
import { Connections } from "./Connections.tsx";
import { EstimateNote, FeatureUsageLine } from "./FeatureUsage.tsx";
import { RECURRING_ADVICE } from "./goalHome/mistakes.ts";
import type { KeptEdit } from "./PromptChoice.tsx";
import { mixUp } from "./session/steps.ts";
import type { StandingExamStart } from "./StandingExam.tsx";
import { StandingRow } from "./StandingRow.tsx";
import { SetUpPanel } from "./SetUpPanel.tsx";
import { byProgress, setUpStatus } from "./standingRows.ts";

/** Mix-ups that come back across concepts (GI4), grouped from what your answers showed, with the concepts each is open on. */
function MixUpsPanel({ groups, onGoal }: { groups: readonly MixUpGroup[]; onGoal: (slug: string) => void }) {
  if (groups.length === 0) return null;
  return (
    <details className="panel transcript mixups-panel">
      <summary>
        <strong>Mix-ups that come back</strong> <span className="muted">{groups.length} across your concepts</span>
      </summary>
      <p className="hint">{RECURRING_ADVICE}</p>
      <ul>
        {groups.map((g) => (
          <li key={g.description}>
            <span>
              {mixUp(g.description)}
              <span className="muted">
                {" "}in{" "}
                {g.concepts.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && ", "}
                    <button type="button" className="link" title={`In “${c.goal}”: ${mixUp(c.description)}`} onClick={() => onGoal(c.goalSlug)}>{c.title}</button>
                  </span>
                ))}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

const FACT_KIND: Record<TranscriptFact["kind"], string> = { mistake: "Recurring mistake", works: "What works", prefers: "Prefers", note: "Note" };

/** The notes by who uses them: each field's tutor, then every tutor (no field). */
function notesByTutor(facts: readonly TranscriptFact[]): { title: string; facts: TranscriptFact[] }[] {
  const fields = [...new Set(facts.map((x) => x.field))].sort((a, b) => Number(a === null) - Number(b === null));
  return fields.map((field) => ({ title: field ? `Your ${field} tutor` : "Every tutor", facts: facts.filter((x) => x.field === field) }));
}

/** What your tutors have noted about you (K4): every note with its source, and a way to delete it. */
function TutorNotes({ facts, onDelete }: { facts: TranscriptFact[]; onDelete: (id: number) => void }) {
  if (facts.length === 0) return null;
  return (
    <details className="panel transcript">
      <summary>
        <strong>What your tutors have noted about you</strong> <span className="muted">{facts.length} note{facts.length === 1 ? "" : "s"}</span>
      </summary>
      <p className="hint">
        Your tutors use these notes, with your levels, to pitch lessons and answers. Grading never sees them. They're written after lessons from what you did and said; delete any you don't want used.
      </p>
      {notesByTutor(facts).map((tutor) => (
        <div key={tutor.title}>
          <h3>{tutor.title}</h3>
          <ul>
            {tutor.facts.map((f) => <Note key={f.id} fact={f} onDelete={onDelete} />)}
          </ul>
        </div>
      ))}
    </details>
  );
}

function Note({ fact, onDelete }: { fact: TranscriptFact; onDelete: (id: number) => void }) {
  return (
    <li>
      <span>
        <span className="tag">{FACT_KIND[fact.kind]}</span> {fact.text}
        <span className="muted fact-source">
          {" "}
          {new Date(fact.createdAt).toLocaleDateString()}
          {fact.goalStatement ? ` · from a lesson on “${fact.goalStatement}”` : ""}
        </span>
      </span>
      <button type="button" className="btn ghost small" onClick={() => onDelete(fact.id)} aria-label={`Delete note: ${fact.text}`}>Delete</button>
    </li>
  );
}

/** How the levels are worked out, and how the exams taken so far went. */
function HowItWorks({ exams }: { exams: StandingState["exams"]["calibration"] }) {
  const { examined, passed } = exams;
  const generous = examined >= 3 && passed / examined < 0.7;
  return (
    <details className="panel how-levels-work">
      <summary><strong>How levels work</strong></summary>
      <p>
        A level is reached when you are proficient in 80% of its topics, and in the levels before it. Only graded work counts, and no model decides it. Topics come from real curricula.
        A standing exam confirms a level; until then it rests on your practice. If your work slips later, the level stays and is marked “needs review”.
      </p>
      <p>
        ✓ proficient · ◐ in your goals · “(part)”: the concept covers part of the topic. A topic counts when you are proficient in a concept that covers all of it, or in every one of two
        or more that cover parts of it.
      </p>
      {examined > 0 && (
        <p>
          Standing exams passed: {passed} of {examined}.{generous && " Your levels from practice may be generous: keep practising before the next exam."}
        </p>
      )}
    </details>
  );
}

/** Your level in each subject, by field (K1, SN5; DESIGN §13a). */
/** The edits subjects were last set up with (PX4), with one subject's changed: kept when it was edited, else none. */
function withEditTried(edits: Record<string, KeptEdit>, subfieldId: string, kept: KeptEdit | undefined): Record<string, KeptEdit> {
  const next = { ...edits };
  if (kept) next[subfieldId] = kept;
  else delete next[subfieldId];
  return next;
}

export function Standing({ onExam, onGoal }: { onExam: (x: StandingExamStart) => void; onGoal: (slug: string) => void }) {
  const [state, setState] = useState<StandingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [facts, setFacts] = useState<TranscriptFact[]>([]);
  useEffect(() => void api.getTranscript().then(setFacts).catch(() => {}), []);
  const removeFact = (id: number) => void api.deleteTranscriptFact(id).then(setFacts).catch((e: Error) => setError(e.message));

  // Answers can arrive out of order: one asked for before the latest shown is dropped.
  const asked = useRef(0);
  const shown = useRef(0);
  const show = (answer: Promise<StandingState>) => {
    const n = ++asked.current;
    return answer
      .then((s) => {
        if (n < shown.current) return;
        shown.current = n;
        setState(s);
        setError(null);
      })
      .catch((e: Error) => setError(e.message));
  };
  const load = () => show(api.getStanding());
  useEffect(() => void load(), []);
  // While subjects are being set up, look again every second or so.
  // An interval, not a timeout per answer: a failed check mustn't stop the polling.
  const running = !!state?.prepare.running;
  const [ran, setRan] = useState(false);
  useEffect(() => {
    if (!running) return;
    setRan(true);
    const t = setInterval(() => void load(), 1500);
    return () => clearInterval(t);
  }, [running]);

  // The edit each subject was last set up with, for Edit again should it fail (PX4).
  const [editsTried, setEditsTried] = useState<Record<string, KeptEdit>>({});
  const setUp = (subfieldId?: string, prompt?: PromptChoice, kept?: KeptEdit) => {
    if (subfieldId) setEditsTried((edits) => withEditTried(edits, subfieldId, prompt?.how === "edited" ? kept : undefined));
    return show(api.setUpSubjects(subfieldId, prompt));
  };

  return (
    <section className="page standing">
      <div className="page-head">
        <h1>Standing</h1>
        <p className="lede">Your level in each subject, worked out from your graded work, and what would take you to the next one.</p>
      </div>

      {error && <p className="alert error" role="alert">{error}</p>}
      {!state && !error && <p className="muted thinking">Loading</p>}

      {state && <SetUpPanel state={state} ran={ran} onSetUpAll={() => setUp()} />}

      {state && state.fields.length === 0 && state.pending.untagged === 0 && <p className="muted">Approve a roadmap and its concepts will appear here, by subject.</p>}

      {state?.fields.map((f) => (
        <div key={f.field} className="section">
          <h2>{f.field}</h2>
          <ul className="panel standing-rows">
            {[...f.subfields].sort(byProgress).map((s) => (
              <StandingRow key={s.id} s={s} ready={state.exams.ready[s.id]} latest={state.exams.latest[s.id]} gap={state.gaps[s.id]} diversity={state.diversity[s.id]} examEstimate={state.estimates?.exam[s.id]} setUp={setUpStatus(s.id, state.toSetUp, state.prepare)} setUpEstimate={state.estimates?.setUp[s.id]} onSetUp={setUp} failedEdit={editsTried[s.id]} onExam={onExam} onGoal={onGoal} />
            ))}
          </ul>
        </div>
      ))}

      <Connections />
      <MixUpsPanel groups={state?.mixUps ?? []} onGoal={onGoal} />
      <TutorNotes facts={facts} onDelete={removeFact} />
      {state && state.fields.length > 0 && <HowItWorks exams={state.exams.calibration} />}
      <FeatureUsageLine what="standing, exams, connections and your tutors' notes" usage={state?.usage} />
    </section>
  );
}
