import { gradeLabel } from "../api.ts";
import { FileTextButton } from "../FileTextButton.tsx";
import { ChosenPdfOptions } from "../PdfOptions.tsx";
import { isScan, type ChosenPdf } from "../pdfChoice.ts";
import { CsvCourse } from "./CsvCourse.tsx";
import { EXAMPLES, KINDS, PLACEHOLDER } from "./options.ts";
import { startField } from "./level.tsx";
import type { GoalFormState } from "./state.ts";

function pageTitle({ editing, first }: GoalFormState): string {
  if (editing) return "Edit goal";
  if (first) return "Set your first goal";
  return "New goal";
}

function pageLede({ editing, started }: GoalFormState): string {
  if (!editing) return 'Be specific. "Pass ARTH 101 with a B" gives your tutor more to work with than "learn art".';
  if (started) {
    return "Your roadmap and progress belong to this goal, so what it was planned for stays fixed. Time and how your tutor works can change any time. To change the rest, start the roadmap over from the goal page (that deletes your progress on it).";
  }
  return "Changes apply right away. If you have a roadmap, its time estimate updates to match.";
}

/** The page's title and the line under it, and a draft from before, if one was restored. */
export function pageHead(form: GoalFormState) {
  const { draftShown, clearForm } = form;
  return (
    <div className="page-head">
      <h1>{pageTitle(form)}</h1>
      <p className="lede">
        {pageLede(form)}
      </p>
      {draftShown && (
        <p className="alert muted-alert" role="status">
          Your draft from before, as you left it.{" "}
          <button type="button" className="link" onClick={clearForm}>Clear form</button>
        </p>
      )}
    </div>
  );
}

/** A new goal's kind: what it is for. It is asked openly, since how the tutor treats graded work goes by it. */
function kindField({ kind, setKind }: GoalFormState) {
  return (
    <fieldset className="field">
      <legend>Kind of goal</legend>
      <div className="pills" role="radiogroup">
        {KINDS.map(({ value, label }) => (
          <label key={value} className={`pill ${kind === value ? "selected" : ""}`}>
            <input type="radio" name="kind" checked={kind === value} onChange={() => setKind(value)} />
            {label}
          </label>
        ))}
      </div>
      <p className="hint">{KINDS.find((each) => each.value === kind)!.hint}{kind === "course" || kind === "exam" ? ". Add its syllabus or outline under More options" : ""}.</p>
    </fieldset>
  );
}

/** "What you want": the goal itself, and why it matters. */
export function wantSection(form: GoalFormState) {
  const { editing, started, kind, statement, setStatement, statementRef, namedGrade, why, setWhy } = form;
  return (
    <div className="section">
      <h2>What you want</h2>
      {!editing && kindField(form)}
      {editing && (
        <p className="hint">
          Kind: <strong>{KINDS.find((k) => k.value === kind)?.label}</strong>. To change the kind, create a new goal.
        </p>
      )}
      {started ? (
        <p className="hint">
          Your goal: <strong>{editing!.statement}</strong>. To learn something else, create a new goal.
        </p>
      ) : (
        <label className="field">
          <span>Your goal</span>
          <input ref={statementRef} value={statement} required maxLength={200} placeholder={PLACEHOLDER[kind]} onChange={(e) => setStatement(e.target.value)} />
          {/* Said here, where it was written, not only at the Grade menu further down. */}
          {namedGrade && <span className="hint" role="status">This will be taught and shown for {gradeLabel(namedGrade)}, from what you wrote. Not for a student in that grade? Change it under {editing ? "Grade below" : "More options"}.</span>}
        </label>
      )}
      {!editing && !statement.trim() && (
        <div className="goal-examples">
          <span className="hint">Or start from one of these:</span>
          {EXAMPLES[kind].map((example) => (
            <button key={example} type="button" className="pill" onClick={() => (setStatement(example), statementRef.current?.focus())}>{example}</button>
          ))}
        </div>
      )}
      <label className="field">
        <span>Why it matters to you <em>optional, but it helps your tutor</em></span>
        <textarea rows={2} value={why} maxLength={1000} placeholder="e.g. I start ML coursework next term" onChange={(e) => setWhy(e.target.value)} />
      </label>
    </div>
  );
}

function documentHeading({ kind, dated }: GoalFormState): string {
  if (kind === "exam") return "Exam outline";
  if (dated) return "Syllabus";
  return "Start from a document";
}

function documentLabel({ kind, dated }: GoalFormState): string {
  if (kind === "exam") return "Upload or paste the exam outline or spec";
  if (dated) return "Upload or paste your course syllabus";
  return "Notes, a course outline or a reading list";
}

/** What lessons do with a PDF to learn from: a scan's pages are pictures, with nothing to look a concept up in. */
function lessonsUse(pdf: ChosenPdf): string {
  if (isScan(pdf)) return "It is used to plan your roadmap: lessons can't teach from a scan's pages.";
  return "Lessons teach from its pages about each concept and show its figures.";
}

/** A new goal's document: a syllabus or an exam outline, or material to learn from. */
export function documentSection(form: GoalFormState) {
  const { dated, wholePdf, pdf, setPdf, pdfChoice, pdfLost, setPdfLost, sourceText, setSourceText, csvCourse, setCsvRoles, setCsvOff, csvFiles, setCsvFiles, csvFilesLost } = form;

  /** A file chosen: what it read goes in the box, and a PDF lost since the app closed is no longer missed. A CSV is read afresh. */
  function chooseFile(text: string) {
    setSourceText(text);
    setPdfLost(false);
    setCsvRoles(null);
    setCsvOff(false);
    setCsvFiles([]);
  }

  return (
    <div className="section">
      <h2>{documentHeading(form)}</h2>
      <label className="field">
        <span>
          {documentLabel(form)}{" "}
          <em>{dated ? "optional, but your roadmap follows it exactly" : "optional: your roadmap is built around what it covers"}</em>
        </span>
        <FileTextButton maxChars={60000} onText={chooseFile} onPdf={setPdf} />
        {pdf && (
          <span className="hint">
            <strong>{pdf.file.name}</strong> is kept with this goal on this computer.
            {/* (A syllabus or an exam outline says what a course covers: it isn't what is taught from.) */}
            {wholePdf && ` ${lessonsUse(pdf)}`}{" "}
            <button type="button" className="link" onClick={() => setPdf(null)}>Use only the text below</button>
          </span>
        )}
        {!pdf && pdfLost && (
          <span className="hint">
            Choose the PDF again: files aren't kept after the app closes.{" "}
            <button type="button" className="link" onClick={() => setPdfLost(false)}>Go on without it</button>
          </span>
        )}
        <textarea
          rows={5}
          value={sourceText}
          maxLength={60000}
          placeholder={dated ? "Weeks, units, readings, exam and due dates…" : "Or paste it here"}
          onChange={(e) => setSourceText(e.target.value)}
        />
      </label>
      {csvCourse && <CsvCourse {...csvCourse} files={csvFiles} lost={csvFilesLost} onFiles={setCsvFiles} onRoles={setCsvRoles} onText={() => setCsvOff(true)} />}
      {pdf && <ChosenPdfOptions pdf={pdf} box={sourceText} choice={pdfChoice} onChange={setPdf} />}
    </div>
  );
}

function deadlineLabel({ kind, dated }: GoalFormState): string {
  if (!dated) return "Deadline";
  if (kind === "exam") return "Exam date";
  return "Final exam or course end";
}

function deadlineField(form: GoalFormState) {
  const { editing, deadline, setDeadline, today } = form;
  return (
    <div className="field">
      <label htmlFor="goal-deadline">
        <span>{deadlineLabel(form)} <em>optional</em></span>
      </label>
      <div className="date-row">
        <input id="goal-deadline" type="date" className={deadline ? "" : "unset"} value={deadline} {...(editing ? {} : { min: today })} onChange={(e) => setDeadline(e.target.value)} />
        {deadline && <button type="button" className="btn ghost small" onClick={() => setDeadline("")}>Clear</button>}
      </div>
      <span className="hint">
        {deadline ? "The plan is paced to this date." : "No date set: your finish date comes from your hours per week and the roadmap's estimate."}
      </span>
    </div>
  );
}

function hoursField({ hours, setHours }: GoalFormState) {
  return (
    <label className="field">
      <span>Hours per week</span>
      <input type="number" min={0.25} max={80} step="any" value={hours} required onChange={(e) => setHours(Number(e.target.value))} />
    </label>
  );
}

/** "Time": the deadline and the hours per week. */
export function timeSection(form: GoalFormState) {
  return (
    <div className="section">
      <h2>Time</h2>
      <div className="grid-2">
        {deadlineField(form)}
        {hoursField(form)}
      </div>
    </div>
  );
}

/** A new goal's deadline, on its own. */
export function deadlineSection(form: GoalFormState) {
  return (
    <div className="section">
      <h2>Deadline</h2>
      {deadlineField(form)}
    </div>
  );
}

/** What a new goal needs besides itself: where the learner starts, and how much time there is. */
export function startSection(form: GoalFormState) {
  return (
    <div className="section">
      <h2>You and your time</h2>
      {startField(form)}
      <div className="grid-2">{hoursField(form)}</div>
    </div>
  );
}

/** "How your tutor works": relaxed or strict, and whether graded work allows outside help. */
export function tutorSection(form: GoalFormState) {
  const { kind, dated, mode, setMode, noOutsideHelp, setNoOutsideHelp } = form;
  return (
    <div className="section">
      <h2>How your tutor works</h2>
      <div className="cards" role="radiogroup">
        <label className={`card-choice ${mode === "relaxed" ? "selected" : ""}`}>
          <input type="radio" name="mode" checked={mode === "relaxed"} onChange={() => setMode("relaxed")} />
          <span className="option-label">Relaxed</span>
          <span className="option-hint">Skip around: study or practice any concept, any time. Checkpoints and reviews are advice.</span>
        </label>
        <label className={`card-choice ${mode === "strict" ? "selected" : ""}`}>
          <input type="radio" name="mode" checked={mode === "strict"} onChange={() => setMode("strict")} />
          <span className="option-label">Strict</span>
          <span className="option-hint">Pass a checkpoint to unlock what's next. Due reviews come first.</span>
        </label>
      </div>
      {dated && (
        <label className="check">
          <input type="checkbox" checked={noOutsideHelp} onChange={(e) => setNoOutsideHelp(e.target.checked)} />
          <span>
            My {kind} doesn't allow outside help on graded work.
            <em> Your tutor never writes graded work for you either way. With this on, it won't look at graded work at all.</em>
          </span>
        </label>
      )}
    </div>
  );
}
