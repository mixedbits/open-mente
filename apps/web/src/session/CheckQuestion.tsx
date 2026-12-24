import { useEffect, useState } from "react";
import * as api from "../api.ts";
import type { CheckResult } from "../api.ts";
import { ActionCost, useActionEstimates } from "../CostEstimate.tsx";
import { GradedQuestion } from "../GradedQuestion.tsx";
import { MathText } from "../MathText.tsx";
import { AskOnPhone, PhoneDraft, usePhotoSubmitted } from "../PhoneLink.tsx";
import { ProblemTools } from "../ProblemTools.tsx";
import { WorkedAnswer } from "../WorkedAnswer.tsx";
import { CheckGrade, CheckOptions, gradingHint, SecondOpinion, submitLabel } from "./checkParts.tsx";

export function CheckQuestion({ sessionId, index, question, problem = false, options, onFigure = false, worked, correctIndex, initial, band = null, onAsk, formulas = false, onAnswered }: { /** The question was answered and graded: the lesson's steps show the check as done once every one is. */ onAnswered?: (r: CheckResult) => void; /** Put this question to the tutor. */ onAsk: (text: string) => void; /** A math or science question (not for the youngest, who give a number or a word): the answer box has the formula editor and symbols. */ formulas?: boolean; /** The age band the page is laid out for. */ band?: api.Band | null; sessionId: string; index: number; question: string; /** Worked out by hand: show the steps and the answer. */ problem?: boolean; /** Multiple choice: pick one; checked against the answer key. */ options?: string[] | undefined; /** A plugin's own question (CH3b): answered on its figure, and checked by it. */ onFigure?: boolean; /** Why its answer is right, once answered. */ worked?: string | undefined; /** Its key, once answered. */ correctIndex?: number | undefined; initial: CheckResult | undefined }) {
  const costs = useActionEstimates();
  const [answer, setAnswer] = useState(initial?.answer ?? "");
  const [result, setResult] = useState<CheckResult | null>(initial ?? null);
  const [rubric, setRubric] = useState<string[] | null>(null);
  /** A problem's final answer, shown once it is graded. */
  const [solution, setSolution] = useState<string | null>(null);
  const [why, setWhy] = useState<string | undefined>(worked);
  const [key, setKey] = useState<number | undefined>(correctIndex);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appealing, setAppealing] = useState(false);
  // A result saved elsewhere (graded from the phone) is shown here too, unless something else is being written in this box.
  const savedSig = initial ? `${initial.score}|${initial.answer}` : "";
  useEffect(() => {
    if (!initial || (result && `${result.score}|${result.answer}` === savedSig)) return;
    if (answer.trim() && answer !== initial.answer && answer !== (result?.answer ?? "")) return;
    setResult(initial);
    setAnswer(initial.answer);
  }, [savedSig]);
  const [reason, setReason] = useState("");

  async function appeal() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.appealCheck(sessionId, index, reason.trim() || null);
      setResult(r.result);
      onAnswered?.(r.result);
      setAppealing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const photoSubmitted = usePhotoSubmitted();
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.checkAnswer(sessionId, index, answer);
      // Submitted: the phone's photo for it is done with (PH10).
      photoSubmitted(`check:${index}`);
      setResult(r.result);
      // A figure can have been changed while this one was graded.
      if (onFigure) setAnswer(r.result.answer);
      onAnswered?.(r.result);
      setRubric(r.rubric);
      setSolution(r.answer ?? null);
      setKey(r.correctIndex);
      setWhy(r.solution);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Checked against a key by code, once: there is no second try, nothing to appeal, and no cost. */
  const keyed = !!options || onFigure;

  /** Where the answer is given: the options, the math editor, or a plain box. */
  function answerBox() {
    // On its figure, in the question itself.
    if (onFigure) return null;
    if (options) {
      // The key comes with the grade, or with the lesson when it was graded elsewhere (the phone, an earlier visit).
      return <CheckOptions name={`check-${sessionId}-${index}`} options={options} answer={answer} result={result} right={key ?? correctIndex} onPick={setAnswer} />;
    }
    if (formulas) {
      return (
        // Math and science: formulas written in the math editor, and the symbols a keyboard lacks.
        <WorkedAnswer
          rows={problem ? 7 : 4}
          value={answer}
          onChange={setAnswer}
          placeholder={problem ? "Work it out: show your steps, then your answer" : "Explain in your own words…"}
          label={problem ? "Your working and answer" : "Your answer"}
          // A photo from the phone sits between the symbols and the box it is read into.
          above={<PhoneDraft k={`check:${index}`} current={answer} onUse={setAnswer} photoGradable />}
        />
      );
    }
    return (
      <textarea
        rows={problem ? 7 : 4}
        value={answer}
        maxLength={6000}
        placeholder={problem ? "Work it out: show your steps, then your answer" : "Explain in your own words…"}
        aria-label={problem ? "Your working and answer" : "Your answer"}
        onChange={(e) => setAnswer(e.target.value)}
      />
    );
  }

  return (
    <div className={`panel check-question ${problem ? "problem" : ""}`} {...(band ? { "data-band": band } : {})}>
      <div className="head-row">
        {problem ? <span className="badge soft">Problem</span> : <span />}
        <span className="row-end">
          {/* A multiple-choice question is answered once: once it is, there is nothing to answer on the phone. */}
          {!onFigure && !(options && result) && <AskOnPhone k={`check:${index}`} />}
          <ProblemTools parts={{ prompt: question, options }} onAsk={onAsk} />
        </span>
      </div>
      <GradedQuestion text={question} answer={onFigure ? { given: answer, isOpen: !result, onGive: setAnswer } : null} />
      {answerBox()}
      {!onFigure && !(options && result) && !(formulas && !options) && <PhoneDraft k={`check:${index}`} current={answer} onUse={setAnswer} {...(options ? { describe: (t: string) => options[Number(t)] ?? t } : { photoGradable: true })} />}
      <div className="actions">
        {/* A multiple-choice question is answered once: its key shows with the result. */}
        {!(keyed && result) && (
          <button type="button" className="btn" disabled={busy || !answer.trim()} onClick={() => void submit()}>
            {submitLabel(busy, keyed, !!result)}
          </button>
        )}
        <span className="hint">{onFigure ? "Checked by code, against the right answer." : gradingHint(!!options, problem)}</span>
        {/* A multiple-choice answer is checked by code: no model is called, so there is nothing to estimate. */}
        {!keyed && <ActionCost estimate={costs?.grade} />}
      </div>
      {result && <CheckGrade result={result} choice={keyed} solution={onFigure ? null : solution} rubric={onFigure ? null : rubric} />}
      {result && (why ?? worked) && (
        <details className="solution" open={result.score < 1}>
          <summary>Worked solution</summary>
          <MathText text={(why ?? worked)!} />
        </details>
      )}
      {result && !keyed && !result.appeal && !result.resubmitted && !appealing && (
        <button type="button" className="btn ghost small appeal" onClick={() => setAppealing(true)}>This grade looks wrong</button>
      )}
      {appealing && <SecondOpinion reason={reason} onReason={setReason} busy={busy} estimate={costs?.appeal} onAppeal={() => void appeal()} onCancel={() => setAppealing(false)} />}
      {error && <p className="alert error">{error}</p>}
    </div>
  );
}
