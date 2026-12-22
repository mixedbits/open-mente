import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { costText } from "./CostEstimate.tsx";
import type { Estimate } from "./api.ts";
import { HomeworkTutor } from "./HomeworkTutor.tsx";
import { ItemCard } from "./practice/ItemCard.tsx";

const MOST_CONCEPTS = 6;

/**
 * Make an assignment (HW3): proved problems on the lesson's concept, and others chosen, made as a worksheet's are,
 * with the number and the cost on the button.
 */
export function MakeAssignment({ slug, conceptId, onMade, onCancel }: { slug: string; /** The lesson it is made in, if in one. */ conceptId: string | null; onMade: (a: api.Assignment) => void; onCancel: () => void }) {
  const [concepts, setConcepts] = useState<{ id: string; title: string }[]>([]);
  const [chosen, setChosen] = useState<string[]>(conceptId ? [conceptId] : []);
  const [count, setCount] = useState(8);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => {
    // Those with problems of their own here (one studied on another roadmap has none to give).
    api.getGoal(slug).then((g) => {
      const own = g.concepts.filter((c) => !c.subgoal && !c.sameAs && !c.big).map((c) => ({ id: c.id, title: c.title }));
      setConcepts(own);
      setChosen((was) => was.filter((id) => own.some((c) => c.id === id)));
    }).catch((e: Error) => setError(e.message));
  }, [slug]);
  useEffect(() => {
    if (!chosen.length) return setEstimate(null);
    let live = true;
    api.worksheetEstimate(slug, chosen.length, count).then((e) => live && setEstimate(e)).catch(() => {});
    return () => void (live = false);
  }, [slug, chosen.length, count]);
  const ready = chosen.length > 0 && count >= Math.max(3, chosen.length) && count <= 20;

  async function make() {
    const under = new AbortController();
    stop.current = under;
    setError(null);
    setProgress("Writing the problems, and proving each…");
    try {
      const a = await api.makeAssignment(slug, { conceptIds: chosen, count, title: title.trim() || null, due: due || null, conceptId }, (p) => p.concept && setProgress(`Writing problems on ${p.concept}, and proving each…`), under.signal);
      onMade(a);
    } catch (e) {
      if (under.signal.aborted) return;
      setError((e as Error).message);
      setProgress(null);
    }
  }
  return (
    <form
      className="homework-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && progress === null) void make();
      }}
    >
      <fieldset disabled={progress !== null}>
        <p className="hint">Problems the app writes and proves. You answer them here, with the tutor beside each, and see how they went once you hand it in.</p>
        <div className="homework-concepts" role="group" aria-label="What it is on">
          {concepts.map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" checked={chosen.includes(c.id)} disabled={!chosen.includes(c.id) && chosen.length >= MOST_CONCEPTS} onChange={(e) => setChosen((was) => (e.target.checked ? [...was, c.id] : was.filter((x) => x !== c.id)))} />
              {c.title}
            </label>
          ))}
        </div>
        <label>
          Problems
          <input type="number" min={3} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </label>
        <label>
          Title (optional)
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Due (optional)
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </fieldset>
      {progress && <p className="hint" role="status">{progress}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="btn primary small" disabled={!ready || progress !== null}>Make it</button>
        {estimate && <span className="hint">{costText(estimate)}</span>}
        <button type="button" className="btn ghost small" onClick={onCancel}>{progress === null ? "Cancel" : "Stop"}</button>
      </div>
    </form>
  );
}

/** The problems of an assignment the app made (HW3), the tutor beside each, and Hand it in. */
export function MadeProblems({ assignment: a, remade, tutor, onItem, onHandedIn, onKept, onError }: {
  assignment: api.Assignment;
  /** By item, bumped when its answer came from the phone: that card starts over with what is kept. */
  remade: Record<string, number>;
  tutor: Awaited<ReturnType<typeof api.homeworkTutor>> | null;
  onItem: (item: NonNullable<NonNullable<api.Assignment["items"]>[number]>) => void;
  onHandedIn: (a: api.Assignment) => void;
  onKept: (key: string, messages: api.HomeworkMessage[]) => void;
  onError: (message: string) => void;
}) {
  const [handing, setHanding] = useState(false);
  /** Answers being graded now: handed in meanwhile, one would be lost. */
  const [grading, setGrading] = useState(0);
  const items = a.items ?? [];
  const blank = items.filter((i) => i && !i.attempts.length).length;
  async function handIn() {
    // (The question may have been up when a submit began.)
    if (grading > 0) return onError("An answer is being graded. Hand it in once it is.");
    setHanding(true);
    try {
      onHandedIn(await api.handInAssignment(a.id));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setHanding(false);
    }
  }
  return (
    <>
      <p className="hint">
        {a.handedInAt
          ? "Handed in. How each went, and its solution, is under it; what you answered counts."
          : "Submit each answer: you can change it until you hand it in. How they went shows then. The tutor sees what you have submitted."}
      </p>
      <ol className="homework-questions" role="list">
        {a.questionList.map((q, i) => (
          <li key={q.key}>
            {items[i] ? <ItemCard key={`${items[i]!.id}-${a.handedInAt ?? "open"}-${remade[items[i]!.id] ?? 0}`} item={items[i]!} n={i + 1} onUpdate={onItem} onGrading={(on) => setGrading((n) => n + (on ? 1 : -1))} band={a.band ?? null} /> : <p className="muted">This problem is gone.</p>}
            {q.key && tutor && !tutor.refused && (
              <div className="actions homework-help">
                <HomeworkTutor key={q.key} assignment={a.id} k={q.key} label={q.label} working={() => ""} initial={tutor.messages.filter((m) => m.key === q.key)} turn={tutor.turns[q.key] ?? null} onKept={(kept) => onKept(q.key!, kept)} />
              </div>
            )}
          </li>
        ))}
      </ol>
      {!a.handedInAt && (
        <div className="actions">
          <ConfirmButton
            className="btn primary small"
            disabled={handing || grading > 0}
            ask={blank ? `${blank} ${blank === 1 ? "problem isn't" : "problems aren't"} answered, and will count as not known. Hand it in?` : "Hand it in? Your answers can't be changed after."}
            yes="Hand it in"
            onConfirm={() => void handIn()}
          >
            {handing ? "Handing in…" : "Hand it in"}
          </ConfirmButton>
          {grading > 0 && <span className="hint" role="status">An answer is being graded.</span>}
        </div>
      )}
    </>
  );
}
