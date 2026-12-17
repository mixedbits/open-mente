import { useCallback, useEffect, useId, useState } from "react";
import * as api from "./api.ts";
import type { PromptKindView, PromptSettings as Settings, TemplatePiece } from "./api.ts";
import { madeDate } from "./howMade.ts";
import { ChangeMarks } from "./PromptChoice.tsx";
import {
  byGroup,
  comparison,
  formChanged,
  inUse,
  kindTag,
  sentTemplate,
  slotsLeftOut,
  templateChanged,
  templateEditor,
  textLabel,
  updatedNotice,
  withSlotAdded,
  withSlotToggled,
  withTemplateText,
  type TemplateEditorPiece,
} from "./promptSettings.ts";

// Settings → Prompts (PX5, D137): what the app asks its models, for each kind of thing it makes. No model is called here.

/** What the app's locked parts (a lesson's check questions) are marked. */
const LOCKED = "The app's, for check questions";

const FORM_WARNING = "You changed the part that asks for the form of the answer: the app may not be able to read what comes back, and the build then fails.";

/** One slot as a chip: what the app puts there, which can be left out and put back, not changed (a locked one stays). */
function SlotChip({ name, description, removed, locked, readOnly, onToggle }: { name: string; description: string; removed: boolean; locked: boolean; readOnly: boolean; onToggle: () => void }) {
  const describedBy = useId();
  if (removed) {
    return (
      <span className="prompt-chip removed">
        <del>{name}</del>
        <button type="button" className="link" aria-label={`Put back ${name}`} onClick={onToggle}>Put back</button>
      </span>
    );
  }
  const canRemove = !readOnly && !locked;
  return (
    <span className="prompt-slot">
      <span className="prompt-chip">
        <span className="badge muted">{locked ? LOCKED : "The app writes"}</span> {name}
        {canRemove && <button type="button" className="icon-btn" aria-label={`Leave out ${name}`} aria-describedby={describedBy} onClick={onToggle}>✕</button>}
      </span>
      {description && <span className="hint" id={describedBy}>{description}</span>}
    </span>
  );
}

/** A text's label above it: the part asking for the form, or the app's locked part. */
function textMark(piece: Extract<TemplateEditorPiece, { kind: "text" }>) {
  if (piece.locked) return <span className="hint">{LOCKED}: always as the app asks</span>;
  if (piece.form) return <span className="hint">The form the app reads its answer in</span>;
  return null;
}

/** One text of a template: a box to change it in, or the text as it is (read only, or locked); its part marked. */
function TemplateTextPiece({ piece, at, readOnly, onChange }: { piece: Extract<TemplateEditorPiece, { kind: "text" }>; at: number; readOnly: boolean; onChange: (text: string) => void }) {
  let className = "prompt-text";
  if (piece.form) className += " prompt-form";
  if (piece.locked) className += " prompt-locked";
  if (readOnly || piece.locked) {
    return (
      <div className={className}>
        {textMark(piece)}
        <pre className="prompt-read">{piece.text}</pre>
      </div>
    );
  }
  const lines = piece.text.split("\n").length;
  return (
    <div className={className}>
      {textMark(piece)}
      <textarea aria-label={textLabel(piece, at)} rows={Math.min(16, Math.max(2, lines))} value={piece.text} onChange={(e) => onChange(e.target.value)} />
      {piece.text !== piece.original && <ChangeMarks before={piece.original} after={piece.text} />}
    </div>
  );
}

/** A kind's template: its text, its slots as chips, and the part asking for the form marked; read only for checks. */
export function TemplateArea({ kind, pieces, readOnly, onChange }: { kind: PromptKindView; pieces: TemplateEditorPiece[]; readOnly: boolean; onChange: (pieces: TemplateEditorPiece[]) => void }) {
  const describe = (name: string) => kind.slots.find((s) => s.name === name)?.description ?? "";
  const leftOut = readOnly ? [] : slotsLeftOut(kind, pieces);
  return (
    <fieldset className="prompt-area">
      <legend>Instructions</legend>
      {pieces.map((piece, i) => {
        if (piece.kind === "slot") {
          return <SlotChip key={i} name={piece.name} description={describe(piece.name)} removed={piece.removed} locked={piece.locked} readOnly={readOnly} onToggle={() => onChange(withSlotToggled(pieces, i))} />;
        }
        return <TemplateTextPiece key={i} piece={piece} at={i} readOnly={readOnly} onChange={(text) => onChange(withTemplateText(pieces, i, text))} />;
      })}
      {leftOut.map((name) => (
        <span key={name} className="prompt-chip removed">
          <del>{name}</del>
          <button type="button" className="link" aria-label={`Put ${name} back at the end`} onClick={() => onChange(withSlotAdded(pieces, name))}>Put back at the end</button>
        </span>
      ))}
    </fieldset>
  );
}

/** **Compare**: the app's before and after an update, and yours against the app's now. */
export function CompareView({ kind }: { kind: PromptKindView }) {
  const compared = comparison(kind);
  return (
    <div className="prompt-compare">
      {compared.update && (
        <div>
          <h4>The app's, when you changed it, and now</h4>
          <ChangeMarks before={compared.update.before} after={compared.update.now} />
        </div>
      )}
      {compared.yours && (
        <div>
          <h4>The app's now, and yours</h4>
          <ChangeMarks before={compared.yours.app} after={compared.yours.yours} />
        </div>
      )}
    </div>
  );
}

/** A read-only kind (checks): the app's instructions, by subject where each has its own. */
function ReadOnlyKind({ kind, checksNote }: { kind: PromptKindView; checksNote: string }) {
  const [at, setAt] = useState(0);
  const variant = kind.variants?.[at];
  const pieces = templateEditor(variant?.app ?? kind.app);
  return (
    <div className="prompt-kind-body">
      <p className="hint">{checksNote}</p>
      {kind.variants && (
        <label className="prompt-choice-row">
          <span className="hint">Subject:</span>
          <select value={at} onChange={(e) => setAt(Number(e.target.value))}>
            {kind.variants.map((v, i) => (
              <option key={v.label} value={i}>{v.label}</option>
            ))}
          </select>
        </label>
      )}
      <TemplateArea kind={kind} pieces={pieces} readOnly onChange={() => {}} />
    </div>
  );
}

/** What the buttons do, with the kind as it is after; `reload` reads every kind again (after a change elsewhere). */
interface KindActions {
  save: (pieces: TemplatePiece[]) => Promise<void>;
  putBack: () => Promise<void>;
  reload: () => void;
}

/** A refusal because the kind was changed elsewhere (another tab) since it was opened. */
function changedElsewhere(e: unknown): boolean {
  return e instanceof api.ApiError && e.status === 409;
}

/** Why a save or a put back failed; changed elsewhere (another tab), with **Reload** to see it. */
export function SaveError({ error, stale, onReload }: { error: string | null; stale: boolean; onReload: () => void }) {
  if (!error) return null;
  return (
    <p className="error-text" role="alert">
      {error} {stale && <button type="button" className="link" onClick={onReload}>Reload</button>}
    </p>
  );
}

/** A kind that can be changed: its template to edit, and **Save as yours**, **Put the app's back**, **Compare with the app's**. */
export function EditableKind({ kind, actions, initial }: { kind: PromptKindView; actions: KindActions; initial?: TemplateEditorPiece[] }) {
  const [pieces, setPieces] = useState<TemplateEditorPiece[]>(initial ?? templateEditor(inUse(kind)));
  const [comparing, setComparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const sent = sentTemplate(pieces);
  const changed = templateChanged(pieces, inUse(kind));
  const notice = updatedNotice(kind);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setStale(changedElsewhere(e));
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="prompt-kind-body">
      {notice && (
        <p className="alert warn">
          {notice} <button type="button" className="link" onClick={() => setComparing(true)}>Compare</button>
        </p>
      )}
      {kind.yours && <p className="hint">Yours, changed {madeDate(kind.yours.changedAt)}: every fresh build of this kind uses it, for every learner.</p>}
      <TemplateArea kind={kind} pieces={pieces} readOnly={false} onChange={setPieces} />
      {formChanged(kind.app, sent) && <p className="alert warn" role="alert">{FORM_WARNING}</p>}
      {comparing && <CompareView kind={kind} />}
      <SaveError error={error} stale={stale} onReload={actions.reload} />
      <div className="actions">
        <button type="button" className="btn" disabled={busy || !changed} onClick={() => void run(() => actions.save(sent))}>Save as yours</button>
        {kind.yours && <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(actions.putBack)}>Put the app's back</button>}
        {kind.yours && <button type="button" className="btn ghost small" onClick={() => setComparing(!comparing)}>Compare with the app's</button>}
      </div>
    </div>
  );
}

/** A kind's row: its name, what it is, and whose instructions it uses. */
export function KindRow({ kind, open, onOpen }: { kind: PromptKindView; open: boolean; onOpen: () => void }) {
  const tag = kindTag(kind);
  return (
    <button type="button" className={`prompt-kind-row${open ? " open" : ""}`} aria-expanded={open} onClick={onOpen}>
      <span className="prompt-kind-name">
        <strong>{kind.name}</strong>
        <span className="hint">{kind.description}</span>
        {updatedNotice(kind) && <span className="hint warn-text">The app's prompt was updated since you changed it.</span>}
      </span>
      <span className={tag === "Yours" ? "badge soft" : "badge muted"}>{kind.readOnly ? "The app's, always" : tag}</span>
    </button>
  );
}

/** The list of kinds by group, the one opened shown under its row. */
export function PromptKindList({ settings, opened, onOpen, onChanged, onReload }: { settings: Settings; opened: string | null; onOpen: (id: string | null) => void; onChanged: (kind: PromptKindView) => void; onReload: () => void }) {
  return (
    <div className="prompt-kinds">
      {byGroup(settings.kinds).map(({ group, kinds }) => (
        <div key={group} className="section">
          <h2>{group}</h2>
          {kinds.map((kind) => (
            <div key={kind.id} className="prompt-kind">
              <KindRow kind={kind} open={opened === kind.id} onOpen={() => onOpen(opened === kind.id ? null : kind.id)} />
              {opened === kind.id && kind.readOnly && <ReadOnlyKind kind={kind} checksNote={settings.checks} />}
              {opened === kind.id && !kind.readOnly && (
                <EditableKind
                  key={`${kind.id}:${kind.yours?.changedAt ?? "app"}`}
                  kind={kind}
                  actions={{
                    save: async (pieces) => onChanged(await api.savePromptTemplate(kind.id, pieces, kind.yours?.changedAt ?? null)),
                    putBack: async () => onChanged(await api.putBackPromptTemplate(kind.id, kind.yours?.changedAt ?? null)),
                    reload: onReload,
                  }}
                />
              )}
            </div>
          ))}
          {group === "Practice" && <p className="hint">{settings.worksheets}</p>}
        </div>
      ))}
    </div>
  );
}

/** Settings → Prompts. */
export function PromptSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let live = true;
    api
      .getPromptSettings()
      .then((s) => live && setSettings(s))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [reads]);
  const reload = useCallback(() => setReads((n) => n + 1), []);
  const changed = (kind: PromptKindView) => {
    setSettings((s) => {
      if (!s) return s;
      return { ...s, kinds: s.kinds.map((k) => (k.id === kind.id ? kind : k)) };
    });
  };
  return (
    <section className="page">
      <div className="page-head">
        <h1>Prompts</h1>
        <p className="lede">What the app asks your models, for everything it makes. Read any of them; change one and it is used from then on, for every learner, until you put the app's back.</p>
      </div>
      {error && <p className="alert error" role="alert">{error}</p>}
      {!settings && !error && <p className="muted thinking">Reading the prompts</p>}
      {settings && <PromptKindList settings={settings} opened={opened} onOpen={setOpened} onChanged={changed} onReload={reload} />}
      <p className="hint">Tutor chats aren't listed: they answer as they do today.</p>
    </section>
  );
}
