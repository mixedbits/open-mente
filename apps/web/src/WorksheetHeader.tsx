import { useState } from "react";
import * as api from "./api.ts";
import { HEADER_FIELD_CHARS, HEADER_FIELDS_MAX, HEADER_LINE_CHARS, type Worksheet, type WorksheetHeader } from "./api.ts";

/** What is being edited: the title, and the rest of the header. */
interface Draft {
  title: string;
  header: WorksheetHeader;
}

/** The top of the printed page, as it will look: the title, who it is from, the grade note, the blanks, the instructions. */
function HeaderPreview({ draft, gradeNote }: { draft: Draft; gradeNote: string | null }) {
  const { title, header } = draft;
  return (
    <div className="sheet-header-preview" aria-label="The top of the printed page">
      <div className="sheet-header-top">
        <div>
          <p className="sheet-header-title">{title || "Untitled"}</p>
          {header.byline && <p className="sheet-header-byline">{header.byline}</p>}
          {header.showGrade && gradeNote && <p className="hint">{gradeNote}</p>}
        </div>
        <ul className="sheet-header-fields" role="list">
          {header.fields.map((f) => (
            <li key={f}>
              {f} <span className="sheet-header-blank" aria-hidden="true" />
            </li>
          ))}
        </ul>
      </div>
      {header.instructions && <p className="sheet-header-instructions">{header.instructions}</p>}
    </div>
  );
}

/** The blanks to fill in: each can be taken off, and one added by name, up to four. */
function FieldsEditor({ fields, onChange }: { fields: string[]; onChange: (fields: string[]) => void }) {
  const [adding, setAdding] = useState("");
  const name = adding.replace(/\s+/g, " ").trim();
  const there = fields.some((f) => f.toLowerCase() === name.toLowerCase());
  const full = fields.length >= HEADER_FIELDS_MAX;
  function add() {
    if (!name || there || full) return;
    onChange([...fields, name]);
    setAdding("");
  }
  return (
    <div className="field">
      <span>Blanks to fill in <em>up to {HEADER_FIELDS_MAX}</em></span>
      <ul className="sheet-header-chips" role="list">
        {fields.map((f) => (
          <li key={f}>
            {f}
            <button type="button" className="icon-btn" aria-label={`Take off ${f}`} onClick={() => onChange(fields.filter((x) => x !== f))}>×</button>
          </li>
        ))}
      </ul>
      {!full && (
        <span className="row-end">
          <input
            value={adding}
            maxLength={HEADER_FIELD_CHARS}
            placeholder="e.g. Class, Period, Score: ___"
            aria-label="A blank to add"
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              add();
            }}
          />
          <button type="button" className="btn ghost small" disabled={!name || there} onClick={add}>Add</button>
        </span>
      )}
    </div>
  );
}

/**
 * The worksheet's header (WH1): shown as it will print, and changed here, with the printed top updating as it is
 * typed. Its title, an instructions line, who it is from, the blanks to fill in and the grade note; and, at will, the
 * header the goal's new worksheets start with. Only text is kept: no model is called, so there is no cost to show.
 */
export function WorksheetHeaderCard({ sheet, onSaved }: { sheet: Worksheet; onSaved: (sheet: Worksheet) => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asDefault, setAsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown: Draft = draft ?? { title: sheet.title, header: sheet.header };
  const set = (header: Partial<WorksheetHeader>) => setDraft({ ...shown, header: { ...shown.header, ...header } });

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.saveWorksheetHeader(sheet.id, draft.title, draft.header, asDefault));
      setDraft(null);
      setAsDefault(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!draft) {
    return (
      <div className="panel sheet-header">
        <HeaderPreview draft={shown} gradeNote={sheet.gradeNote} />
        <div className="actions">
          <button type="button" className="btn ghost small" onClick={() => setDraft(shown)}>Edit header</button>
        </div>
      </div>
    );
  }
  return (
    <form className="panel sheet-header editing" onSubmit={(e) => (e.preventDefault(), void save())}>
      <HeaderPreview draft={shown} gradeNote={sheet.gradeNote} />
      <label className="field">
        <span>Title</span>
        <input value={shown.title} maxLength={120} required onChange={(e) => setDraft({ ...shown, title: e.target.value })} />
      </label>
      <label className="field">
        <span>Instructions <em>optional</em></span>
        <input value={shown.header.instructions ?? ""} maxLength={HEADER_LINE_CHARS} placeholder="e.g. Show your work. No calculators." onChange={(e) => set({ instructions: e.target.value || null })} />
      </label>
      <label className="field">
        <span>From <em>optional: a teacher, a class</em></span>
        <input value={shown.header.byline ?? ""} maxLength={HEADER_LINE_CHARS} placeholder="e.g. Ms. Rivera · Period 3" onChange={(e) => set({ byline: e.target.value || null })} />
      </label>
      <FieldsEditor fields={shown.header.fields} onChange={(fields) => set({ fields })} />
      {sheet.gradeNote && (
        <label className="check">
          <input type="checkbox" checked={shown.header.showGrade} onChange={(e) => set({ showGrade: e.target.checked })} />
          <span>Show “{sheet.gradeNote}”</span>
        </label>
      )}
      <label className="check">
        <input type="checkbox" checked={asDefault} onChange={(e) => setAsDefault(e.target.checked)} />
        <span>Use this header for new worksheets on this goal <em>(each keeps its own title)</em></span>
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="btn small" disabled={busy || !shown.title.trim()}>{busy ? "Saving…" : "Save header"}</button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => (setDraft(null), setAsDefault(false), setError(null))}>Cancel</button>
        <span className="hint">The PDF uses it from the next time it is made.</span>
      </div>
    </form>
  );
}
