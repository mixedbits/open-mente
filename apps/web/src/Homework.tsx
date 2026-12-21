import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { FileTextButton } from "./FileTextButton.tsx";
import { MathText } from "./MathText.tsx";
import { WorkedAnswer } from "./WorkedAnswer.tsx";

type Question = api.AssignmentQuestion;

/** Correcting the split (HW1a): question `i` and the next as one; their working goes together. */
export function mergeNext(qs: readonly Question[], i: number): Question[] {
  const a = qs[i];
  const b = qs[i + 1];
  if (!a || !b) return [...qs];
  const working = [a.working, b.working].filter((w) => w.trim()).join("\n\n");
  return [...qs.slice(0, i), { label: a.label, prompt: `${a.prompt}\n\n${b.prompt}`, working }, ...qs.slice(i + 2)];
}

/** "Due Jan 10" (or "Due today", "Was due Jan 3"), or nothing: as the due date reads against today. */
export function dueLine(due: string | null, today: string = new Date().toLocaleDateString("en-CA")): string | null {
  if (!due) return null;
  const day = new Date(`${due}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(due.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
  if (due === today) return "Due today";
  return due < today ? `Was due ${day}` : `Due ${day}`;
}

/** How far it is worked: "2 of 5 questions worked". */
const workedLine = (a: api.AssignmentSummary) => `${a.worked} of ${a.questions} question${a.questions === 1 ? "" : "s"} worked`;

/**
 * Homework (HW1a, D170): a goal's assignments, the soonest due first, or one lesson's (in its Homework tab). One is
 * added from a PDF or pasted text; its questions are split out by their numbering, to be corrected; each has a box
 * for your working. Opened, it shows in the list's place.
 */
export function Homework({ slug, lessons, conceptId = null }: { slug: string; lessons: { id: string; title: string }[]; /** One lesson's homework (its tab): added for it. */ conceptId?: string | null }) {
  const [list, setList] = useState<api.AssignmentSummary[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    api.listAssignments(slug, conceptId).then((l) => live && setList(l)).catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug, conceptId, version]);

  if (open !== null) {
    return (
      <AssignmentView
        id={open}
        onBack={() => {
          setOpen(null);
          setVersion((v) => v + 1);
        }}
      />
    );
  }
  return (
    <div className="panel homework">
      <div>
        <h2>Homework</h2>
        <p className="muted">Assignments from your course, to work through here: upload one, check how its questions were split, and write your working under each.</p>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {list && list.length === 0 && !adding && <p className="muted">No assignments yet.</p>}
      {list && list.length > 0 && (
        <ul className="homework-list" role="list">
          {list.map((a) => (
            <li key={a.id}>
              <button type="button" className="link" onClick={() => setOpen(a.id)}>{a.title}</button>
              <span className="hint">
                {[dueLine(a.due), !conceptId && a.lesson, workedLine(a)].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <AddAssignment
          slug={slug}
          lessons={lessons}
          conceptId={conceptId}
          onAdded={(a) => {
            setAdding(false);
            setOpen(a.id);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <div className="actions">
          <button type="button" className="btn secondary small" onClick={() => setAdding(true)}>Add an assignment</button>
        </div>
      )}
    </div>
  );
}

function AddAssignment({ slug, lessons, conceptId, onAdded, onCancel }: { slug: string; lessons: { id: string; title: string }[]; conceptId: string | null; onAdded: (a: api.Assignment) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [lesson, setLesson] = useState(conceptId ?? "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = title.trim() && text.trim();
  async function add() {
    setBusy(true);
    setError(null);
    try {
      onAdded(await api.addAssignment(slug, { title: title.trim(), due: due || null, conceptId: lesson || null, material: text }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <form
      className="homework-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void add();
      }}
    >
      <label>
        Title
        <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Problem set 3" />
      </label>
      <label>
        Due (optional)
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      {!conceptId && lessons.length > 0 && (
        <label>
          For the lesson
          <select value={lesson} onChange={(e) => setLesson(e.target.value)}>
            <option value="">None in particular</option>
            {lessons.map((l) => (
              <option key={l.id} value={l.id}>{l.title}</option>
            ))}
          </select>
        </label>
      )}
      <FileTextButton
        maxChars={api.MAX_ASSIGNMENT_TEXT}
        label="Upload a PDF or text file"
        onText={(t, name) => {
          setText(t);
          if (!title.trim()) setTitle(name.slice(0, 200));
        }}
      />
      <label>
        The assignment's text
        <textarea rows={10} value={text} maxLength={api.MAX_ASSIGNMENT_TEXT} onChange={(e) => setText(e.target.value)} placeholder="Paste the assignment, or upload its PDF above. Its numbered questions are split out for you to check." />
      </label>
      <p className="hint">A scan or a photo of the page has no text to read here yet: type or paste its questions.</p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="btn primary small" disabled={!ready || busy}>{busy ? "Adding…" : "Add it"}</button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Saves each question's working a moment after it is written (and at once when the assignment is closed). */
function useWorkingSaver(id: number, onError: (message: string) => void) {
  const pending = useRef(new Map<number, { text: string; timer: ReturnType<typeof setTimeout> }>());
  const save = (position: number, text: string) => {
    pending.current.delete(position);
    api.saveWorking(id, position, text).catch((e: Error) => onError(e.message));
  };
  useEffect(() => {
    const now = pending.current;
    return () => {
      for (const [position, p] of now) {
        clearTimeout(p.timer);
        save(position, p.text);
      }
    };
  }, [id]);
  return {
    later(position: number, text: string) {
      const was = pending.current.get(position);
      if (was) clearTimeout(was.timer);
      pending.current.set(position, { text, timer: setTimeout(() => save(position, text), 800) });
    },
    /** Every save waiting, sent now: before the questions are changed. */
    flush() {
      for (const [position, p] of [...pending.current]) {
        clearTimeout(p.timer);
        save(position, p.text);
      }
    },
  };
}

/** One assignment: its instructions, then each question with a box for your working; Correct the split edits them. */
export function AssignmentView({ id, onBack }: { id: number; onBack: () => void }) {
  const [a, setA] = useState<api.Assignment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Question[] | null>(null);
  const [busy, setBusy] = useState(false);
  const saver = useWorkingSaver(id, setError);
  useEffect(() => {
    api.getAssignment(id).then(setA).catch((e: Error) => setError(e.message));
  }, [id]);

  async function saveSplit(questions: Question[]) {
    setBusy(true);
    try {
      setA(await api.updateAssignment(id, { questions: questions.map((q) => ({ ...q, label: q.label.trim() || "?", prompt: q.prompt.trim() })) }));
      setEditing(null);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!a) {
    return (
      <div className="panel homework">
        <button type="button" className="btn ghost small" onClick={onBack}>← Homework</button>
        {error ? <p className="error-text" role="alert">{error}</p> : <p className="muted thinking">Loading the assignment</p>}
      </div>
    );
  }
  const put = (i: number, q: Partial<Question>) => setEditing((qs) => qs && qs.map((x, j) => (j === i ? { ...x, ...q } : x)));
  return (
    <div className="panel homework assignment">
      <div className="head-row">
        <button type="button" className="btn ghost small" onClick={onBack}>← Homework</button>
      </div>
      <h2>{a.title}</h2>
      <p className="hint">{[dueLine(a.due), a.lesson, a.graded && "To hand in"].filter(Boolean).join(" · ")}</p>
      {a.intro && <MathText className="homework-intro" text={a.intro} />}
      {error && <p className="error-text" role="alert">{error}</p>}

      {editing ? (
        <div className="homework-split">
          <p className="hint">Fix how the questions were split: edit one, join it to the next, or remove it. Your working stays with its question.</p>
          {editing.some((q) => q.working.length > api.MAX_ASSIGNMENT_WORKING) && <p className="error-text" role="alert">A joined question's working is longer than one can be ({api.MAX_ASSIGNMENT_WORKING.toLocaleString()} characters): join fewer.</p>}
          <ol role="list">
            {editing.map((q, i) => (
              <li key={i} className="homework-split-row">
                <label className="homework-label">
                  Number
                  <input value={q.label} maxLength={20} onChange={(e) => put(i, { label: e.target.value })} />
                </label>
                <label>
                  Question
                  <textarea rows={Math.min(10, q.prompt.split("\n").length + 1)} value={q.prompt} maxLength={api.MAX_ASSIGNMENT_TEXT} onChange={(e) => put(i, { prompt: e.target.value })} />
                </label>
                <div className="actions">
                  {i < editing.length - 1 && <button type="button" className="btn ghost small" onClick={() => setEditing(mergeNext(editing, i))}>Join with the next</button>}
                  {editing.length > 1 && (
                    <ConfirmButton key={`${i}:${editing.length}`} className="btn ghost small" ask="Remove it, with your working on it?" yes="Remove it" skip={!q.working.trim()} onConfirm={() => setEditing(editing.filter((_, j) => j !== i))}>
                      Remove
                    </ConfirmButton>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <div className="actions">
            <button type="button" className="btn ghost small" disabled={editing.length >= api.MAX_ASSIGNMENT_QUESTIONS} onClick={() => setEditing([...editing, { label: String(editing.length + 1), prompt: "", working: "" }])}>Add a question</button>
            <button type="button" className="btn primary small" disabled={busy || editing.some((q) => !q.prompt.trim()) || editing.reduce((n, q) => n + q.prompt.trim().length, 0) > api.MAX_ASSIGNMENT_TEXT || editing.some((q) => q.working.length > api.MAX_ASSIGNMENT_WORKING)} onClick={() => void saveSplit(editing)}>{busy ? "Saving…" : "Save the questions"}</button>
            <button type="button" className="btn ghost small" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <ol className="homework-questions" role="list">
            {a.questionList.map((q, i) => (
              <li key={`${i}:${q.label}`}>
                <div className="homework-question">
                  <strong className="homework-number">{q.label}.</strong>
                  <MathText text={q.prompt} />
                </div>
                <WorkedAnswer
                  value={q.working}
                  rows={5}
                  max={api.MAX_ASSIGNMENT_WORKING}
                  label={`Your working for question ${q.label}`}
                  placeholder="Your working"
                  onChange={(text) => {
                    setA((now) => now && { ...now, questionList: now.questionList.map((x, j) => (j === i ? { ...x, working: text } : x)) });
                    saver.later(i, text);
                  }}
                />
              </li>
            ))}
          </ol>
          <div className="actions">
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                saver.flush();
                setEditing(a.questionList.map((q) => ({ ...q })));
              }}
            >
              Correct the split
            </button>
            <ConfirmButton key={a.id} className="btn ghost small" ask="Delete this assignment and your working on it?" yes="Delete it" onConfirm={() => void api.deleteAssignment(a.id).then(onBack, (e: Error) => setError(e.message))}>
              Delete
            </ConfirmButton>
          </div>
        </>
      )}
    </div>
  );
}
