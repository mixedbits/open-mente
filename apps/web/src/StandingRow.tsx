import { useId, useState } from "react";
import { LuChevronRight } from "react-icons/lu";
import * as api from "./api.ts";
import type { Estimate, ExamReady, PromptChoice, StandingDiversity, StandingEntry, StandingExamView, StandingGap, StandingRung, StandingSubfield } from "./api.ts";
import { EstimateNote } from "./FeatureUsage.tsx";
import { MadeLine } from "./HowMade.tsx";
import { EditAgainActions, PromptMenu, type KeptEdit } from "./PromptChoice.tsx";
import type { StandingExamStart } from "./StandingExam.tsx";
import { canSetUp, isConfirmed, levelName, nextAction, progressOf, reached, type RowAction, type SetUpStatus } from "./standingRows.ts";

interface Props {
  s: StandingSubfield;
  ready: ExamReady | undefined;
  latest: Omit<StandingExamView, "items"> | undefined;
  gap: StandingGap | undefined;
  diversity: StandingDiversity | undefined;
  examEstimate: Estimate | undefined;
  /** Where its setting up stands (SN7); null when there is nothing to do. */
  setUp: SetUpStatus | null;
  setUpEstimate: Estimate | undefined;
  /** Set it up; `prompt` (PX4): its syllabus's prompt chosen on Try again, `kept` an edit, for Edit again if it fails. */
  onSetUp: (id: string, prompt?: PromptChoice, kept?: KeptEdit) => void;
  /** The edit its last setting up was tried with, kept for Edit again (PX4). */
  failedEdit?: KeptEdit | undefined;
  onExam: (x: StandingExamStart) => void;
  onGoal: (slug: string) => void;
}

/** The id of a row's subject, which its buttons are described by: their own words are the same in every row. */
const nameId = (s: StandingSubfield) => `standing-${s.id}`;

/** One subject on the Standing page (SN5): its level, how far the next one is and the one thing to do next; opened, everything behind that. */
export function StandingRow(props: Props) {
  const { s, ready, latest, gap, setUp } = props;
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const action = nextAction(ready, latest, gap, setUp);
  return (
    <li className={setUp?.kind === "now" ? "standing-row being-set-up" : "standing-row"}>
      <div className="standing-line">
        <button type="button" className="standing-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
          <LuChevronRight aria-hidden="true" />
          <span className="standing-name" id={nameId(s)}>{s.name}</span>
          <LevelBadges s={s} />
          <ProgressToNext s={s} setUp={setUp} />
        </button>
        {action && <ActionButton {...props} action={action} />}
      </div>
      {open && (
        <div id={bodyId} className="standing-body">
          <Details {...props} action={action} />
        </div>
      )}
    </li>
  );
}

function LevelBadges({ s }: { s: StandingSubfield }) {
  const { rusty, ahead } = s.standing ?? {};
  const confirmed = isConfirmed(s);
  return (
    <span className="standing-level">
      <span className={`badge ${reached(s) >= 0 ? "ok" : "muted"}`}>{levelName(s)}</span>
      {confirmed && <span className="badge soft">confirmed by exam</span>}
      {ahead && <span className="badge soft">ahead</span>}
      {rusty && <span className="badge muted">needs review</span>}
    </span>
  );
}

function ProgressToNext({ s, setUp }: { s: StandingSubfield; setUp: SetUpStatus | null }) {
  if (setUp?.kind === "now") return <span className="standing-progress"><span className="thinking">{setUp.text}</span></span>;
  if (setUp?.kind === "waiting") return <span className="standing-progress muted">Waiting its turn</span>;
  if (setUp?.kind === "failed") return <span className="standing-progress error-text">Couldn't be set up</span>;
  const progress = progressOf(s);
  if (!progress) return <span className="standing-progress muted">{noProgressText(s)}</span>;
  return (
    <span className="standing-progress">
      <span className="bar" aria-hidden="true"><span style={{ width: `${Math.round(progress.share * 100)}%` }} /></span>
      <span className="muted">{progress.text}</span>
    </span>
  );
}

function noProgressText(s: StandingSubfield): string {
  if (!s.standing) return "Not set up yet";
  if (s.standing.unwritten) return `${s.standing.unwritten} level not set up yet`;
  return "Top level reached";
}

/** The button for what a row offers, with its cost where a model is used. */
function ActionButton({ s, action, examEstimate, setUpEstimate, onSetUp, failedEdit, onExam, onGoal }: Props & { action: RowAction }) {
  if (action.kind === "set-up") return <SetUpButton s={s} again={action.again} estimate={setUpEstimate} onSetUp={onSetUp} failedEdit={failedEdit} />;
  if (action.kind === "plan") return <PlanGoal s={s} gap={action.gap} onGoal={onGoal} />;
  if (action.kind === "continue-exam") {
    return <button type="button" className="btn small" aria-describedby={nameId(s)} onClick={() => onExam({ id: action.exam.id })}>{action.exam.kind === "original_work" ? "Continue the work" : "Continue the exam"}</button>;
  }
  const { name, originalWork } = action.ready;
  return (
    <span className="standing-action">
      <button type="button" className="btn small" aria-describedby={nameId(s)} onClick={() => onExam({ subfieldId: s.id, subfieldName: s.name, rungName: name, originalWork, estimate: examEstimate ?? null })}>
        {originalWork ? "Start the original work" : "Take the exam"}
      </button>
      <EstimateNote estimate={examEstimate} />
    </span>
  );
}

function SetUpButton({ s, again, estimate, onSetUp, failedEdit }: { s: StandingSubfield; again: boolean; estimate: Estimate | undefined; onSetUp: Props["onSetUp"]; failedEdit: KeptEdit | undefined }) {
  function press(prompt?: PromptChoice, kept?: KeptEdit) {
    // The button goes away: the keyboard stays on its row, which says how it goes.
    document.getElementById(nameId(s))?.closest("button")?.focus();
    onSetUp(s.id, prompt, kept);
    return Promise.resolve(null);
  }
  const target = { kind: "syllabus" as const, subfield: s.id };
  const about = `the levels of ${s.name}`;
  // Set up with an edited prompt that failed (PX4): Edit again, or set it up fresh.
  if (again && failedEdit) return <EditAgainActions target={target} about={about} kept={failedEdit} cost={estimate} onRun={press} />;
  return (
    <span className="standing-action">
      <button type="button" className="btn secondary small" aria-describedby={nameId(s)} onClick={() => void press()}>{again ? "Try again" : "Set up"}</button>
      {/* Try again with its syllabus's prompt chosen (PX4): the ⌄ has the same prompt as last time, or an edit. */}
      {again && <PromptMenu target={target} what="syllabus" about={about} label={`Prompt for setting up ${s.name}`} onRun={press} />}
      <EstimateNote estimate={estimate} />
    </span>
  );
}

/** A goal for the next level, made in one click (K5). */
function PlanGoal({ s, gap, onGoal }: { s: StandingSubfield; gap: StandingGap; onGoal: (slug: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function plan() {
    setBusy(true);
    setError(null);
    api.createNextRungGoal(s.id).then((g) => onGoal(g.slug), (e: Error) => {
      setError(e.message);
      setBusy(false);
    });
  }
  return (
    <span className="standing-action">
      <button type="button" className="btn secondary small" disabled={busy} title={`Makes a goal from the ${gap.rungName} topics still open`} aria-label={busy ? undefined : `Plan a goal for ${gap.rungName}`} aria-describedby={nameId(s)} onClick={plan}>
        {busy ? "Creating…" : "Plan a goal"}
      </button>
      {error && <span className="error-text" role="alert">{error}</span>}
    </span>
  );
}

function Details({ s, ready, gap, diversity, setUp, setUpEstimate, action, onSetUp, failedEdit, onGoal }: Props & { action: RowAction | null }) {
  const uncovered = gap?.entries.filter((e) => !e.inGoals).length ?? 0;
  return (
    <>
      <p className="muted">
        {s.conceptCount} concept{s.conceptCount === 1 ? "" : "s"} in your goals · {s.ladder.name} levels
      </p>
      {setUp?.kind === "needed" && <p>Set it up to write the topics of its levels, or to count your newest concepts on them.</p>}
      {setUp?.kind === "failed" && <p className="error-text">It couldn't be set up: {setUp.message}</p>}
      {/* (The row has room for one button: an exam takes it.) */}
      {canSetUp(setUp) && action?.kind !== "set-up" && <SetUpButton s={s} again={setUp?.kind === "failed"} estimate={setUpEstimate} onSetUp={onSetUp} failedEdit={failedEdit} />}
      {s.standing?.ahead && <p>Ahead: the {s.standing.ahead} topics are done already. That level is yours once the ones before it are reached.</p>}
      {s.standing?.rusty && <p>Needs review: your work no longer holds this level (a score that fell, or a while without practice). Reviews bring it back.</p>}
      {gap && gap.entries.length > 0 && (
        <p>
          <strong>Next: {gap.rungName}.</strong> {gap.needed} more topic{gap.needed === 1 ? "" : "s"}, out of {gap.entries.length} still open{inGoalsNote(uncovered)}
        </p>
      )}
      <ExamNote s={s} ready={ready} />
      {/* (The row has room for one button: an exam takes it, and the goal is planned from here.) */}
      {gap && uncovered > 0 && action?.kind !== "plan" && <PlanGoal s={s} gap={gap} onGoal={onGoal} />}
      <StudiedFrom d={diversity} />
      {s.rungs && s.rungs.length > 0 && <MadeLine target={{ kind: "syllabus", id: s.id, what: "syllabus" }} />}
      {s.rungs?.map((r) => <Level key={r.rung} level={r} reached={r.rung <= reached(s)} open={r.rung === s.standing?.next?.rung} />)}
    </>
  );
}

function inGoalsNote(uncovered: number): string {
  if (uncovered === 0) return ", all in your goals already.";
  return ` (${uncovered} not in any of your goals yet).`;
}

/** What the exam for the level reached is, or why there isn't one now. Nothing before the first level. */
function ExamNote({ s, ready }: { s: StandingSubfield; ready: ExamReady | undefined }) {
  if (!ready || reached(s) < 0) return null;
  if (ready.rung === null) return <p className="muted">{ready.reason}</p>;
  return (
    <p className="muted">
      {ready.originalWork
        ? `To confirm ${ready.name}: one open problem that needs original work, with a week to hand it in.`
        : `To confirm ${ready.name}: a timed, closed-book exam on its topics.`}
    </p>
  );
}

const TRY_ANOTHER_KIND: Record<string, string> = {
  lesson: "Add a book, paper or video to this goal's resources and assign it as a reading, or answer a connection question.",
  link: "Study it directly too: a lesson on one of its concepts, or one of your resources.",
};

/** What you've studied this subject from (N3). One kind of source alone is a weak base. */
function StudiedFrom({ d }: { d: StandingDiversity | undefined }) {
  if (!d || d.kinds.length === 0) return null;
  return (
    <p className={`studied-from${d.single ? " single" : ""}`}>
      <span className="muted">Studied from: {d.kinds.map((k) => `${k.label} (${k.count})`).join(", ")}.</span>
      {d.single && <span> One kind of resource so far. {TRY_ANOTHER_KIND[d.kinds[0]!.kind] ?? "Try a different kind too: another of your resources, or a connection question."}</span>}
    </p>
  );
}

const TOPIC_MARK = { done: { mark: "✓", label: "Proficient" }, planned: { mark: "◐", label: "In your goals" }, open: { mark: "·", label: "Not yet in your goals" } };

function topicState(e: StandingEntry): keyof typeof TOPIC_MARK {
  if (e.mastered) return "done";
  return e.concepts.length > 0 ? "planned" : "open";
}

function Topic({ entry }: { entry: StandingEntry }) {
  const state = topicState(entry);
  return (
    <li className={state}>
      <span className="entry-mark" aria-label={TOPIC_MARK[state].label}>{TOPIC_MARK[state].mark}</span>
      <span>
        {entry.text}
        {entry.concepts.map((c) => (
          <span key={c.id} className="tag" title={`From your goal: ${c.goalSlug}${c.coverage === "part" ? " — covers part of this" : ""}`}>
            {c.mastered ? "✓ " : ""}
            {c.title}
            {c.coverage === "part" ? " (part)" : ""}
          </span>
        ))}
      </span>
    </li>
  );
}

/** One level and its topics. */
function Level({ level, reached, open }: { level: StandingRung; reached: boolean; open: boolean }) {
  const planned = level.entries.filter((e) => topicState(e) === "planned").length;
  return (
    <details className="rung" open={open}>
      <summary>
        <strong>{level.name}</strong>
        {reached && <span className="badge ok">reached</span>}
        {!reached && level.met && <span className="badge soft">topics done</span>}
        <span className="muted">
          {level.masteredCount} of {level.entries.length} topics{planned > 0 ? ` · ${planned} in your goals` : ""}
        </span>
      </summary>
      <p className="muted rung-capability">{level.capability}</p>
      <ul className="rung-entries">
        {level.entries.map((e) => <Topic key={e.id} entry={e} />)}
      </ul>
    </details>
  );
}
