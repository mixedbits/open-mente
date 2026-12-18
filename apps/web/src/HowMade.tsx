import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Modal } from "./Modal.tsx";
import * as api from "./api.ts";
import type { BuildRecordView, CodeStep, ModelStep, RecordAnswer, RecordVersion } from "./api.ts";
import { currentVersion, madeDate, showAllText, mainStep, modelName, promptText, shortened, splitMaterial, summaryLine, tokensText, useOpenHowMade, type MadeTarget, type PromptPart } from "./howMade.ts";

// How what a model made was made (PX1, PX2): a quiet line where it is shown, and a page with its versions and steps.

const LINK_TEXT: Record<MadeTarget["what"], string> = {
  lesson: "How this was made",
  draft: "How this draft was made",
  roadmap: "How this roadmap was made",
  problems: "How these were made",
  worksheet: "How this was made",
  checkpoint: "How this was made",
  check: "How this was made",
  additions: "How these were made",
  goals: "How these were made",
  resources: "How these were made",
  syllabus: "How this was made",
  question: "How this was made",
};

const TITLE: Record<MadeTarget["what"], string> = {
  lesson: "How this lesson was made",
  draft: "How this draft was made",
  roadmap: "How this roadmap was made",
  problems: "How these problems were made",
  worksheet: "How this worksheet was made",
  checkpoint: "How this checkpoint was made",
  check: "How this check was made",
  additions: "How these additions were made",
  goals: "How these goals were made",
  resources: "How these resources were made",
  syllabus: "How this syllabus was made",
  question: "How this question was made",
};

/** "Written Dec 17 by claude-haiku-5-5 · How this was made". */
export function MadeLineView({ version, what, onOpen, extra }: { version: RecordVersion; what: MadeTarget["what"]; onOpen: () => void; extra?: ReactNode }) {
  return (
    <p className="hint made-line">
      Written {madeDate(version.createdAt)} by {modelName(version.model)} ·{" "}
      <button type="button" className="link" onClick={onOpen}>{LINK_TEXT[what]}</button>
      {extra && <> · {extra}</>}
    </p>
  );
}

/** The line, for anything a model made: nothing when no record was kept of how it was made. */
export function MadeLine({ target, extra }: { target: MadeTarget; /** A control beside the link (a lesson's Versions, LC1). */ extra?: ReactNode }) {
  const open = useOpenHowMade();
  const [version, setVersion] = useState<RecordVersion | null>(null);
  useEffect(() => {
    let live = true;
    setVersion(null);
    api
      .getRecordVersions(target.kind, target.id)
      .then((r) => live && setVersion(currentVersion(r)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [target.kind, target.id]);
  if (!version) return extra ? <p className="hint made-line">{extra}</p> : null;
  return <MadeLineView version={version} what={target.what} onOpen={() => open(target)} extra={extra} />;
}

/** Text in a monospace box; long text shows its start until it is opened. */
function LongText({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const cut = shortened(text);
  if (!cut || all) return <pre className="queue-output-text made-text">{text}</pre>;
  return (
    <>
      <pre className="queue-output-text made-text">{cut.shown}</pre>
      <button type="button" className="link made-more" onClick={() => setAll(true)}>{showAllText(cut.lines)}</button>
    </>
  );
}

function PromptPartView({ part }: { part: PromptPart }) {
  if (part.kind === "text") return <LongText text={part.text} />;
  return (
    <details className="made-material">
      <summary>
        <span className="badge muted">Material</span> {part.label} · {part.words.toLocaleString("en-US")} words
      </summary>
      <pre className="queue-output-text made-text">{part.text}</pre>
    </details>
  );
}

/** A prompt's text, the material it was sent closed. */
function PromptText({ text }: { text: string }) {
  return (
    <>
      {splitMaterial(text).map((part, i) => (
        <PromptPartView key={i} part={part} />
      ))}
    </>
  );
}

function ModelStepView({ step }: { step: ModelStep }) {
  const failed = step.status !== "ok";
  return (
    <>
      <div className="made-step-head">
        <span className="badge soft">Prompt</span>
        <strong>{step.label}</strong>
        <span className="hint">
          {modelName(step.model)} · {tokensText(step)}
          {step.costUsd !== null && ` · ${api.formatUsd(step.costUsd)}`}
          {failed && ` · ${step.status === "cancelled" ? "stopped" : "failed"}`}
        </span>
      </div>
      {step.system && (
        <details className="made-part">
          <summary>Instructions</summary>
          <PromptText text={step.system} />
        </details>
      )}
      <details className="made-part">
        <summary>Request</summary>
        {step.messages.map((m, i) => (
          <PromptText key={i} text={m.text} />
        ))}
      </details>
    </>
  );
}

function CodeStepView({ step }: { step: CodeStep }) {
  return (
    <>
      <div className="made-step-head">
        <span className="badge muted">Code</span>
        <strong>{step.label}</strong>
      </div>
      <p className="hint">{step.found}</p>
    </>
  );
}

/** One version's steps, numbered, with its summary and **Copy the prompt**. */
export function RecordSteps({ record }: { record: BuildRecordView }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const main = mainStep(record);
  const copy = () => {
    if (!main) return;
    void navigator.clipboard.writeText(promptText(main)).then(
      () => setCopied("yes"),
      () => setCopied("failed"),
    );
  };
  return (
    <>
      <div className="made-summary">
        <p className="muted">{summaryLine(record)}</p>
        {main && (
          <button type="button" className="btn ghost small" onClick={copy}>
            {copied === "yes" ? "Copied" : "Copy the prompt"}
          </button>
        )}
        {copied === "failed" && <span className="hint">It couldn't be copied.</span>}
      </div>
      <ol className="made-steps">
        {record.steps.map((step, i) => (
          <li key={i} className="made-step">
            {step.kind === "model" ? <ModelStepView step={step} /> : <CodeStepView step={step} />}
          </li>
        ))}
      </ol>
    </>
  );
}

/** "Version 3 · Dec 17", newest first: the one shown is marked. */
function VersionTabs({ versions, shown, onPick }: { versions: RecordVersion[]; shown: number; onPick: (version: number) => void }) {
  if (versions.length < 2) return null;
  return (
    <div className="segmented" role="tablist" aria-label="Versions">
      {versions.map((v) => (
        <button key={v.version} type="button" role="tab" aria-selected={v.version === shown} className={v.version === shown ? "active" : ""} onClick={() => onPick(v.version)}>
          Version {v.version} · {madeDate(v.createdAt)}
        </button>
      ))}
    </div>
  );
}

/** One version's steps, or why there are none, read when it is shown: the newest that the lesson or draft is first. */
function RecordBody({ target }: { target: MadeTarget }) {
  const [answer, setAnswer] = useState<RecordAnswer | null>(null);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    api
      .getRecord(target.kind, target.id, version)
      .then((r) => live && setAnswer(r))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [target.kind, target.id, version]);

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!answer) return <p className="muted thinking">Opening the record</p>;
  if (!answer.record) return <p className="muted">Nothing was kept of how this was made: it was made before records were kept.</p>;
  return (
    <>
      <VersionTabs versions={answer.versions} shown={answer.record.version} onPick={setVersion} />
      <RecordSteps key={answer.record.id} record={answer.record} />
    </>
  );
}

/**
 * How a lesson or a roadmap was made (PX1), over the page it was opened from, which stays as it was (a lesson's
 * answers being typed are kept): version by version, each step in order, what each model call was told and asked,
 * what code checked. Closed with Back, Esc or ×. Reading it calls no model; nothing here can be changed yet.
 */
export function HowMadeDialog({ target, onClose }: { target: MadeTarget; onClose: () => void }) {
  return createPortal(<HowMadePanel target={target} onClose={onClose} />, document.body);
}

/** The dialog itself, where it is put. */
export function HowMadePanel({ target, onClose }: { target: MadeTarget; onClose: () => void }) {
  return (
    <Modal title={TITLE[target.what]} onClose={onClose}>
      <div className="how-made">
        <button type="button" className="icon-btn how-made-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>×</button>
        <RecordBody target={target} />
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onClose} autoFocus>← Back to the {target.what}</button>
        </div>
      </div>
    </Modal>
  );
}
