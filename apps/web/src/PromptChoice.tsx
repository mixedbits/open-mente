import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import * as api from "./api.ts";
import type { Estimate, LessonQueueView, PromptChoice, PromptStart, PromptTarget, PromptToEdit, QueueItem } from "./api.ts";
import { ActionCost, costText, modelsText } from "./CostEstimate.tsx";
import { Modal } from "./Modal.tsx";
import { useQueue } from "./queueContext.ts";
import {
  aroundChanges,
  choiceHint,
  choiceToSend,
  editorPieces,
  isChanged,
  sameState,
  sentPieces,
  undone,
  withMaterialToggled,
  withText,
  wordDiff,
  type BuiltWhat,
  type ChoiceHow,
  type EditorPiece,
  type EditorPrompt,
  type SameState,
} from "./promptChoice.ts";

// Building a lesson or a roadmap again with the prompt chosen (PX3, D137): **Build it fresh** (as before), **Same as
// last time**, or **Edit…**.

/** "Prompt: Build it fresh · Same as last time · Edit…", with a line saying what the choice builds from. */
export function PromptChoiceControl({ how, onPick, same, what, learnerName }: {
  how: Exclude<ChoiceHow, "edit">;
  onPick: (how: ChoiceHow) => void;
  same: SameState;
  what: BuiltWhat;
  learnerName: string | null;
}) {
  const labelId = useId();
  const sameOff = !same?.available;
  let sameTitle: string | undefined;
  if (same && !same.available) sameTitle = same.reason;
  return (
    <div className="prompt-choice">
      <div className="prompt-choice-row">
        <span className="hint" id={labelId}>Prompt:</span>
        <div className="segmented" role="radiogroup" aria-labelledby={labelId}>
          <button type="button" role="radio" aria-checked={how === "fresh"} className={how === "fresh" ? "active" : ""} onClick={() => onPick("fresh")}>
            Build it fresh
          </button>
          <button type="button" role="radio" aria-checked={how === "same"} className={how === "same" ? "active" : ""} disabled={sameOff} title={sameTitle} onClick={() => onPick("same")}>
            Same as last time
          </button>
          <button type="button" role="radio" aria-checked={false} onClick={() => onPick("edit")}>
            Edit…
          </button>
        </div>
      </div>
      <p className="hint">{choiceHint(how, what, learnerName)}</p>
      {same && !same.available && <p className="hint">Same as last time: {same.reason}</p>}
    </div>
  );
}

/**
 * The choice for a lesson or a roadmap built again: what the version there is allows, the choice made, and the
 * editor, open or not. Fresh unless something else is picked, so the button beside it builds as before. Read again
 * when `version` changes (a new draft is the one there is now).
 */
export function usePromptChoice(target: PromptTarget | null, version: unknown = null) {
  const [how, setHow] = useState<"fresh" | "same">("fresh");
  const [last, setLast] = useState<PromptToEdit | null>(null);
  const [editing, setEditing] = useState(false);
  const key = target ? `${target.kind}:${target.goal}:${target.conceptId ?? ""}:${String(version)}` : "";
  useEffect(() => {
    setLast(null);
    setHow("fresh");
    if (!target) return;
    let live = true;
    api
      .getPromptToEdit(target, "last")
      .then((p) => live && setLast(p))
      .catch((e: Error) => live && setLast({ available: false, reason: e.message, learnerName: null }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const same = sameState(last);
  const pick = (picked: ChoiceHow) => {
    if (picked === "edit") setEditing(true);
    else setHow(picked);
  };
  return {
    how,
    pick,
    same,
    learnerName: last?.learnerName ?? null,
    editing,
    setEditing,
    /** What the build is asked for with; nothing for fresh. */
    choice: choiceToSend(how, same),
  };
}

export type PromptChoiceState = ReturnType<typeof usePromptChoice>;

/** A piece of text with its changes marked: added text green, removed text struck through. */
export function ChangeMarks({ before, after }: { before: string; after: string }) {
  const parts = aroundChanges(wordDiff(before, after));
  return (
    <p className="prompt-diff" aria-label="Your changes">
      {parts.map((part, i) => {
        if (part.kind === "added") return <ins key={i}>{part.text}</ins>;
        if (part.kind === "removed") return <del key={i}>{part.text}</del>;
        return <span key={i}>{part.text}</span>;
      })}
    </p>
  );
}

/** One area of the prompt (Instructions or Request): text to change, material as chips. */
export function PromptArea({ title, pieces, onChange }: { title: string; pieces: EditorPiece[]; onChange: (pieces: EditorPiece[]) => void }) {
  return (
    <fieldset className="prompt-area">
      <legend>{title}</legend>
      {pieces.map((piece, i) => {
        if (piece.kind === "material") {
          const name = `${piece.label} · ${piece.words.toLocaleString("en-US")} words`;
          if (piece.removed) {
            return (
              <span key={i} className="prompt-chip removed">
                <del>{name}</del>
                <button type="button" className="link" onClick={() => onChange(withMaterialToggled(pieces, i))}>Put back</button>
              </span>
            );
          }
          return (
            <span key={i} className="prompt-chip" title="Material is sent as it is, fenced: it can be removed, not changed">
              <span className="badge muted">Material</span> {name}
              <button type="button" className="icon-btn" aria-label={`Remove ${piece.label}`} onClick={() => onChange(withMaterialToggled(pieces, i))}>✕</button>
            </span>
          );
        }
        const lines = piece.text.split("\n").length;
        return (
          <div key={i} className="prompt-text">
            <textarea aria-label={title} rows={Math.min(16, Math.max(2, lines))} value={piece.text} onChange={(e) => onChange(withText(pieces, i, e.target.value))} />
            {piece.text !== piece.original && <ChangeMarks before={piece.original} after={piece.text} />}
          </div>
        );
      })}
    </fieldset>
  );
}

/** What comes back is checked as before, whatever the prompt asks. */
const CHECKED: Record<PromptTarget["kind"], string> = {
  lesson: "What comes back is still checked by code: the form the app reads, proofs of worked examples and answers, answer-key checks, reading level and the source check. An edit can change what is asked, not what is accepted.",
  plan: "What comes back is still checked by code: the form the app reads, the roadmap's checks and its time fit. An edit can change what is asked, not what is accepted.",
};

/** "≈ 12k tokens in · ≈ $0.02–0.05". */
function EditorCost({ tokens, estimate }: { tokens: number | null; estimate: Estimate | null }) {
  if (tokens === null) return null;
  const tokensIn = `≈ ${api.formatTokens(tokens)} tokens in`;
  if (!estimate) return <span className="hint">{tokensIn}</span>;
  return <span className="hint" title={modelsText(estimate)}>{tokensIn} · {costText(estimate)}</span>;
}

/** The start choices: the edit a failed build was made with, last time's, a fresh one. */
function StartChoice({ start, onPick, lastVersion, lastAvailable, hasItem }: { start: PromptStart; onPick: (start: PromptStart) => void; lastVersion: number | null; lastAvailable: boolean; hasItem: string | null }) {
  const labelId = useId();
  const isItem = typeof start !== "string";
  let lastLabel = "Last time's";
  if (lastVersion) lastLabel = `Last time's (version ${lastVersion})`;
  return (
    <div className="prompt-choice-row">
      <span className="hint" id={labelId}>Start from:</span>
      <div className="segmented" role="radiogroup" aria-labelledby={labelId}>
        {hasItem && (
          <button type="button" role="radio" aria-checked={isItem} className={isItem ? "active" : ""} onClick={() => onPick({ item: hasItem })}>
            Your edit
          </button>
        )}
        <button type="button" role="radio" aria-checked={start === "last"} className={start === "last" ? "active" : ""} disabled={!lastAvailable} onClick={() => onPick("last")}>
          {lastLabel}
        </button>
        <button type="button" role="radio" aria-checked={start === "fresh"} className={start === "fresh" ? "active" : ""} onClick={() => onPick("fresh")}>
          A fresh one
        </button>
      </div>
    </div>
  );
}

/** The prompt, read for where it starts. */
function useStartingPrompt(target: PromptTarget, start: PromptStart) {
  const [opened, setOpened] = useState<{ prompt: EditorPrompt; recordId: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = typeof start === "string" ? start : `item:${start.item}`;
  useEffect(() => {
    let live = true;
    setOpened(null);
    setError(null);
    api
      .getPromptToEdit(target, start)
      .then((p) => {
        if (!live) return;
        if (!p.available) return setError(p.reason);
        setOpened({ prompt: { system: editorPieces(p.system), user: editorPieces(p.user) }, recordId: p.recordId });
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { opened, setOpened, error };
}

type OpenedPrompt = { prompt: EditorPrompt; recordId: number | null };

/**
 * What building with the prompt as it is costs, worked out again a moment after it changes. Until then none is
 * shown: an estimate is only ever of the prompt it was worked out for.
 */
function usePromptEstimate(target: PromptTarget, opened: OpenedPrompt | null) {
  const [cost, setCost] = useState<{ of: OpenedPrompt; tokens: number; estimate: Estimate | null } | null>(null);
  useEffect(() => {
    if (!opened) return;
    let live = true;
    const timer = setTimeout(() => {
      api
        .estimatePrompt(target, opened.recordId, sentPieces(opened.prompt.system), sentPieces(opened.prompt.user))
        .then((c) => live && setCost({ of: opened, ...c }))
        .catch(() => live && setCost(null));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  if (!opened || cost?.of !== opened) return null;
  return { tokens: cost.tokens, estimate: cost.estimate };
}

export interface PromptEditorProps {
  target: PromptTarget;
  /** "a new lesson for "Osmosis"", "a new roadmap draft". */
  about: string;
  /** Where it opens: last time's when there is one, else a fresh one (`startFor`); a failed edit's for **Edit again**. */
  start: PromptStart;
  same: SameState;
  /** Build with the prompt: returns why it couldn't be, or null once the queue has it. */
  onBuild: (choice: PromptChoice) => Promise<string | null>;
  onClose: () => void;
  /** The build button, where it does more than build ("Delete progress and build with this prompt"). */
  buildLabel?: string;
}

/** The editor: the main step's prompt, its changes marked, its material as chips, its estimate. */
export function PromptEditorDialog(props: PromptEditorProps) {
  return createPortal(<PromptEditor {...props} />, document.body);
}

export function PromptEditor({ target, about, start: firstStart, same, onBuild, onClose, buildLabel = "Build with this prompt" }: PromptEditorProps) {
  const [start, setStart] = useState<PromptStart>(firstStart);
  const { opened, setOpened, error } = useStartingPrompt(target, start);
  const cost = usePromptEstimate(target, opened);
  const [busy, setBusy] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const item = typeof firstStart === "string" ? null : firstStart.item;
  const lastVersion = same?.available ? same.version : null;
  const changed = opened ? isChanged(opened.prompt) : false;
  const change = (part: keyof EditorPrompt, pieces: EditorPiece[]) => opened && setOpened({ ...opened, prompt: { ...opened.prompt, [part]: pieces } });
  const undo = () => opened && setOpened({ ...opened, prompt: { system: undone(opened.prompt.system), user: undone(opened.prompt.user) } });
  const build = async () => {
    if (!opened) return;
    setBusy(true);
    setBuildError(null);
    const why = await onBuild({ how: "edited", fromRecordId: opened.recordId, system: sentPieces(opened.prompt.system), user: sentPieces(opened.prompt.user) });
    if (!why) return onClose();
    setBusy(false);
    setBuildError(why);
  };
  return (
    <Modal title={`Edit the prompt · ${about}`} busy={busy} onClose={onClose}>
      {/* Escape closes the editor only: not a panel it was opened from (React passes keys up through the portal). */}
      <div
        className="prompt-editor"
        onKeyDown={(e) => {
          if (e.key === "Escape") e.stopPropagation();
        }}
      >
        <StartChoice start={start} onPick={setStart} lastVersion={lastVersion} lastAvailable={!!same?.available} hasItem={item} />
        {error && <p className="error-text" role="alert">{error}</p>}
        {!opened && !error && <p className="muted thinking">Opening the prompt</p>}
        {opened && (
          <>
            <PromptArea title="Instructions" pieces={opened.prompt.system} onChange={(p) => change("system", p)} />
            <PromptArea title="Request" pieces={opened.prompt.user} onChange={(p) => change("user", p)} />
            <p className="hint">{CHECKED[target.kind]}</p>
          </>
        )}
        {buildError && <p className="error-text" role="alert">{buildError}</p>}
        <div className="actions">
          <EditorCost tokens={cost?.tokens ?? null} estimate={cost?.estimate ?? null} />
          <button type="button" className="btn ghost small" disabled={!changed || busy} onClick={undo}>Undo my changes</button>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="btn" disabled={!opened || busy} onClick={() => void build()}>{buildLabel}</button>
        </div>
      </div>
    </Modal>
  );
}

/** Where the editor opens from the choice: last time's prompt when there is one, else a fresh one. */
export function startFor(same: SameState): PromptStart {
  if (same?.available) return "last";
  return "fresh";
}

/** What the editor says it builds. */
export function aboutText(item: Pick<QueueItem, "kind" | "conceptTitle">): string {
  if (item.kind === "plan") return "a new roadmap draft";
  return `a new lesson for "${item.conceptTitle ?? "this concept"}"`;
}

/** The target of a queue item's build: its lesson's concept, or its goal's roadmap. */
export function targetOf(item: Pick<QueueItem, "kind" | "goalSlug" | "conceptId">): PromptTarget {
  if (item.kind === "plan") return { kind: "plan", goal: item.goalSlug, conceptId: null };
  return { kind: "lesson", goal: item.goalSlug, conceptId: item.conceptId };
}

/** Build a queue item's lesson or roadmap again with a prompt: in place of the item. */
export function rebuildItem(item: Pick<QueueItem, "kind" | "goalSlug" | "conceptId">, choice: PromptChoice): Promise<LessonQueueView> {
  if (item.kind === "plan") return api.queuePlan(item.goalSlug, null, choice);
  return api.rebuildLesson(item.goalSlug, item.conceptId!, null, choice);
}

/** Does a failed item offer **Edit again** and **Build it fresh**: it was built with an edited prompt. */
export function offersEditAgain(item: Pick<QueueItem, "state" | "promptHow">): boolean {
  return item.state === "failed" && item.promptHow === "edited";
}

/**
 * For a build with an edited prompt that failed: **Edit again** (the editor, with that edit) and **Build it fresh**
 * (with its estimate). The lesson or draft there was stays either way.
 */
export function PromptFailureActions({ item, cost, act }: { item: QueueItem; cost: Estimate | null | undefined; act?: (p: Promise<LessonQueueView>) => void }) {
  const { queueChanged } = useQueue();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Whether last time's prompt is there to start from instead: found out once the editor is opened.
  const { same } = usePromptChoice(editing ? targetOf(item) : null);
  if (!offersEditAgain(item)) return null;
  const send = (p: Promise<LessonQueueView>) => {
    if (act) return act(p);
    p.then(queueChanged, (e: Error) => setError(e.message));
  };
  const target = targetOf(item);
  return (
    <>
      <button type="button" className="btn secondary small" onClick={() => setEditing(true)}>Edit again</button>
      <button type="button" className="btn ghost small" onClick={() => send(rebuildItem(item, { how: "fresh" }))}>Build it fresh</button>
      <ActionCost estimate={cost} />
      {error && <span className="error-text" role="alert">{error}</span>}
      {editing && (
        <PromptEditorDialog
          target={target}
          about={aboutText(item)}
          start={{ item: item.id }}
          same={same}
          onBuild={async (choice) => {
            try {
              const view = await rebuildItem(item, choice);
              if (act) act(Promise.resolve(view));
              else queueChanged(view);
              return null;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}
