import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { costText, useActionEstimates } from "./CostEstimate.tsx";
import { FileTextButton } from "./FileTextButton.tsx";
import { HomeworkGrade } from "./HomeworkGrade.tsx";
import { HomeworkTutor } from "./HomeworkTutor.tsx";
import { MadeProblems, MakeAssignment } from "./HomeworkMade.tsx";
import { GradedQuestion } from "./GradedQuestion.tsx";
import { MathText } from "./MathText.tsx";
import { Modal } from "./Modal.tsx";
import { PdfPages } from "./PdfPages.tsx";
import { AskOnPhone, PhoneAnswers, PhoneDraft, PhonePages } from "./PhoneLink.tsx";
import { base64 } from "./phone/encoding.ts";
import { shrink } from "./phone/shrink.ts";
import { WorkedAnswer } from "./WorkedAnswer.tsx";

type Question = api.AssignmentQuestion;

/** Correcting the split (HW1a): question `i` and the next as one; their working goes together. */
export function mergeNext(qs: readonly Question[], i: number): Question[] {
  const a = qs[i];
  const b = qs[i + 1];
  if (!a || !b) return [...qs];
  const working = [a.working, b.working].filter((w) => w.trim()).join("\n\n");
  const also = [...(a.also ?? []), ...(b.key ? [b.key] : []), ...(b.also ?? [])];
  return [...qs.slice(0, i), { ...a, ...(also.length ? { also } : {}), prompt: `${a.prompt}\n\n${b.prompt}`, working }, ...qs.slice(i + 2)];
}

/** Homework in its own wide window, from the strip at the right. */
export function HomeworkModal({ open, onClose, initialAssignmentId = null, ...of }: Parameters<typeof Homework>[0] & { open: boolean; onClose: () => void }) {
  // Made when it is first opened, and kept after: closing it loses nothing typed, read or being made.
  const [made, setMade] = useState(open);
  if (open && !made) setMade(true);
  if (!made) return null;
  return (
    <Modal title="Homework" keep shown={open} onClose={onClose}>
      <button type="button" className="icon-btn homework-close" aria-label="Close" onClick={onClose}>×</button>
      <Homework {...of} initialAssignmentId={initialAssignmentId} />
    </Modal>
  );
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
 * Homework (HW1a, D170): a goal's assignments, the soonest due first, or one lesson's. One is
 * added from a PDF or pasted text; its questions are split out by their numbering, to be corrected; each has a box
 * for your working. Opened, it shows in the list's place.
 */
export function Homework({ slug, lessons, conceptId = null, initialAssignmentId = null }: { slug: string; lessons: { id: string; title: string }[]; /** One lesson's homework (its tab): added for it. */ conceptId?: string | null; /** Assignment opened from the calendar (CAL2). */ initialAssignmentId?: number | null }) {
  const [list, setList] = useState<api.AssignmentSummary[] | null>(null);
  const [open, setOpen] = useState<number | null>(initialAssignmentId);
  useEffect(() => {
    if (initialAssignmentId != null) setOpen(initialAssignmentId);
  }, [initialAssignmentId]);
  const [adding, setAdding] = useState(false);
  const [making, setMaking] = useState(false);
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
                {[a.handedInAt ? "Handed in" : dueLine(a.due), !conceptId && a.lesson, workedLine(a)].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
      {making ? (
        <MakeAssignment
          slug={slug}
          conceptId={conceptId}
          onMade={(a) => {
            setMaking(false);
            setOpen(a.id);
          }}
          onCancel={() => setMaking(false)}
        />
      ) : adding ? (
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
          <button type="button" className="btn ghost small" onClick={() => setMaking(true)}>Make an assignment</button>
        </div>
      )}
    </div>
  );
}

/**
 * An assignment's pages as JPEGs (base64), in order (HW1b): photos made smaller, and a PDF's pages drawn, at most
 * `most` in all. Says what was left out.
 */
async function pagesOf(files: File[], most: number, onProgress: (text: string) => void): Promise<{ pages: string[]; problem: string | null }> {
  const pages: string[] = [];
  const problems: string[] = [];
  for (const file of files) {
    if (pages.length >= most) {
      problems.push(`${file.name} was left out: an assignment keeps at most ${most} pages.`);
      continue;
    }
    onProgress(`Preparing ${file.name}…`);
    try {
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
        const { drawPages } = await import("./pdfFigures.ts");
        // One page past the room there is, to tell when some are left out.
        const room = most - pages.length;
        const drawn = await drawPages(await file.arrayBuffer(), Array.from({ length: room + 1 }, (_, i) => i + 1), (done) => onProgress(`Preparing ${file.name}: page ${done}…`));
        const last = drawn.at(-1)?.page ?? 0;
        const missing = Array.from({ length: last }, (_, i) => i + 1).filter((n) => !drawn.some((d) => d.page === n));
        if (missing.length) problems.push(`Page ${missing.join(", ")} of ${file.name} couldn't be drawn.`);
        if (!drawn.length) problems.push(`${file.name} has no page that could be drawn.`);
        if (drawn.length > room) problems.push(`Only the first ${room} pages of ${file.name} were taken: an assignment keeps at most ${most}.`);
        for (const d of drawn.slice(0, room)) {
          // A page too large to send (a noisy scan) is made smaller, as a photo is.
          const large = d.data.length > api.MAX_PAGE_BASE64;
          pages.push(large ? base64(await shrink(new File([Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0))], file.name))) : d.data);
        }
      } else pages.push(base64(await shrink(file)));
    } catch {
      problems.push(`${file.name} couldn't be opened. A JPEG, a PNG or a PDF works.`);
    }
  }
  return { pages, problem: problems.join(" ") || null };
}

function AddAssignment({ slug, lessons, conceptId, onAdded, onCancel }: { slug: string; lessons: { id: string; title: string }[]; conceptId: string | null; onAdded: (a: api.Assignment) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [lesson, setLesson] = useState(conceptId ?? "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Its pages as pictures (HW1b), each with whether it was read into the text. */
  const [pages, setPages] = useState<{ data: string; read: boolean }[]>([]);
  /** The PDF its text was read from (HW5): kept with it, to show as its pages. */
  const [pdf, setPdf] = useState<File | null>(null);
  const unread = pages.filter((p) => !p.read).length;
  const [readable, setReadable] = useState(true);
  useEffect(() => {
    let live = true;
    api.pagesReadable(slug).then((r) => live && setReadable(r)).catch(() => {});
    return () => {
      live = false;
    };
  }, [slug]);
  /** The reading under way: stopped by Stop, and when the form goes (each page is paid for). */
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);
  const textNow = useRef(text);
  textNow.current = text;
  const [progress, setProgress] = useState<string | null>(null);
  /** Made, but not all its pages sent: they can be sent again, and nothing else changed here. */
  const [made, setMade] = useState<api.Assignment | null>(null);
  const costs = useActionEstimates();
  const phoneTarget = `/api/goals/${encodeURIComponent(slug)}/assignments`;
  const ready = title.trim() && text.trim();
  const working = busy || progress !== null;

  async function choose(files: File[]) {
    if (!files.length) return;
    setError(null);
    setProgress("Preparing the pages…");
    const got = await pagesOf(files, api.MAX_ASSIGNMENT_PAGES - pages.length, setProgress);
    setPages((p) => [...p, ...got.pages.map((data) => ({ data, read: false }))].slice(0, api.MAX_ASSIGNMENT_PAGES));
    setError(got.problem);
    setProgress(null);
  }
  /** Each page not read yet, in order, into the text as it comes: stopped by one that fails, to be asked again. */
  async function readPages() {
    const stop = new AbortController();
    reading.current = stop;
    setError(null);
    const empty: number[] = [];
    for (const [i, page] of pages.entries()) {
      if (page.read) continue;
      setProgress(`Reading page ${i + 1} of ${pages.length}…`);
      try {
        const got = await api.readAssignmentPage(slug, page.data, stop.signal);
        if (stop.signal.aborted) return;
        if (!got) empty.push(i + 1);
        const next = [textNow.current.trimEnd(), got].filter(Boolean).join("\n\n");
        if (next.length > api.MAX_ASSIGNMENT_TEXT) throw new Error("its text doesn't fit: an assignment is at most 200,000 characters.");
        textNow.current = next;
        setText(next);
        setPages((ps) => ps.map((p) => (p === page ? { ...p, read: true } : p)));
      } catch (e) {
        if (stop.signal.aborted) return;
        setProgress(null);
        setError(`Page ${i + 1}: ${(e as Error).message}`);
        return;
      }
    }
    setProgress(null);
    if (empty.length) setError(`No text was found on page ${empty.join(", ")}. It is kept with the assignment.`);
  }
  function stopReading() {
    reading.current?.abort();
    setProgress(null);
  }
  /** Pages the phone sent while the assignment was being added are kept with it too; then their link has no more to do. */
  async function takeLastPages(id: number, linked: boolean) {
    for (let n = pages.length; ; ) {
      const phone = await api.phoneStatus(phoneTarget).catch((e) => {
        // With no phone link, there is nothing to take: its status failing isn't the pages'.
        if (linked) throw e;
        return { open: false as const };
      });
      if (!phone.open) return;
      const next = phone.photos?.[0];
      if (!next || n >= api.MAX_ASSIGNMENT_PAGES) break;
      const data = base64(await api.phonePhotoBytes(phoneTarget, next.key, next.at));
      await api.discardPhonePhoto(phoneTarget, next.key, next.at);
      // Among the form's own from here, so it is sent again with them if this fails.
      setPages((p) => [...p, { data, read: false }]);
      await api.addAssignmentPage(id, n++, data);
    }
    await api.closePhoneLink(phoneTarget).catch(() => {});
  }
  /** "Open it without them": what is left on the phone's link goes with it, not to the next assignment. */
  async function openWithout(a: api.Assignment) {
    await api.closePhoneLink(phoneTarget).catch(() => {});
    onAdded(a);
  }
  async function add() {
    setBusy(true);
    setError(null);
    let a = made;
    try {
      // A page the phone just sent isn't here yet: not left behind.
      const phone = made ? null : await api.phoneStatus(phoneTarget).catch(() => null);
      if (phone?.open && phone.photos?.length && pages.length < api.MAX_ASSIGNMENT_PAGES) {
        setError("Another page is coming from your phone. Check it, then add the assignment.");
        setBusy(false);
        return;
      }
      a ??= await api.addAssignment(slug, { title: title.trim(), due: due || null, conceptId: lesson || null, material: text });
      setMade(a);
      if (pdf) await api.keepAssignmentPdf(a.id, base64(new Uint8Array(await pdf.arrayBuffer())));
      // (A page already there is put in its own place again.)
      for (const [i, p] of pages.entries()) await api.addAssignmentPage(a.id, i, p.data);
      await takeLastPages(a.id, !!made || !!phone?.open);
      onAdded(a);
    } catch (e) {
      setError(a ? `The assignment was added, but not all of its pages were kept: ${(e as Error).message}` : (e as Error).message);
      setBusy(false);
    }
  }
  return (
    <form
      className="homework-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !working) void add();
      }}
    >
      <fieldset disabled={busy || !!made}>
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
      {/* Not while pages are read: a scan chosen then would be read among them. */}
      <fieldset disabled={working}>
      <FileTextButton
        maxChars={api.MAX_ASSIGNMENT_TEXT}
        label="Upload a PDF or text file"
        onText={(t, name) => {
          if (!title.trim()) setTitle(name.slice(0, 200));
          // A scan has no text: its pages are read as pictures.
          if (!t) return;
          // Pages were read into the text already: added after them, not in their place.
          setText((was) => (pages.some((p) => p.read) ? `${was.trimEnd()}\n\n${t}`.slice(0, api.MAX_ASSIGNMENT_TEXT) : t));
        }}
        onPdf={(p) => {
          if (p && !p.text) return void choose([p.file]);
          setPdf(p?.file ?? null);
        }}
      />
      </fieldset>
      {pdf && (
        <p className="hint">
          {pdf.name} is kept with the assignment, to read beside its questions. <button type="button" className="link" onClick={() => setPdf(null)}>Keep only the text</button>
        </p>
      )}
      <div className="homework-pages-pick">
        <div className="actions">
          <label className={`btn ghost small file-pick ${working || made || pages.length >= api.MAX_ASSIGNMENT_PAGES ? "disabled" : ""}`}>
            <input
              type="file"
              multiple
              accept="image/*,.pdf,application/pdf"
              disabled={working || pages.length >= api.MAX_ASSIGNMENT_PAGES}
              onChange={(e) => {
                void choose([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            {pages.length ? "Add more pages" : "Add photos or a scanned PDF"}
          </label>
          <PhoneAnswers target={phoneTarget} label="Take photos with my phone" what="It opens a page in your phone's browser, to photograph the assignment's pages in order: each shows here.">
            {(button) => (
              <>
                {button}
                <PhonePages room={busy || made || progress?.startsWith("Preparing") ? 0 : api.MAX_ASSIGNMENT_PAGES - pages.length} full={pages.length >= api.MAX_ASSIGNMENT_PAGES} onPage={(data) => setPages((p) => [...p, { data, read: false }])} />
              </>
            )}
          </PhoneAnswers>
          {unread > 0 && readable && (
            <>
              <button type="button" className="btn secondary small" disabled={working} onClick={() => void readPages()}>
                {unread < pages.length ? "Read the rest" : pages.length === 1 ? "Read the page" : `Read the ${pages.length} pages`}
              </button>
              {costs?.assignmentPage && <span className="hint">{costText(costs.assignmentPage, "a page")}</span>}
            </>
          )}
        </div>
        {progress && (
          <p className="hint" role="status">
            {progress} {progress.startsWith("Reading") && <button type="button" className="link" onClick={stopReading}>Stop</button>}
          </p>
        )}
        {pages.length > 0 && (
          <ol className="homework-thumbs" role="list">
            {pages.map((p, i) => (
              <li key={i}>
                <img src={`data:image/jpeg;base64,${p.data}`} alt={`Page ${i + 1}`} />
                <button type="button" className="btn ghost small" disabled={working} aria-label={`Remove page ${i + 1}`} onClick={() => setPages(pages.filter((_, j) => j !== i))}>Remove</button>
              </li>
            ))}
          </ol>
        )}
        {!readable && <p className="hint">Your tutor has no model that can see pictures, so pages can be kept with the assignment but not read: type or paste its questions below.</p>}
      </div>
      <label>
        The assignment's text
        <textarea rows={10} value={text} maxLength={api.MAX_ASSIGNMENT_TEXT} onChange={(e) => setText(e.target.value)} placeholder="Paste the assignment, or upload its PDF above. Its numbered questions are split out for you to check." />
      </label>
      {unread < pages.length && <p className="hint">Read from the pictures: check it against the pages before you add it.</p>}
      </fieldset>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" className="btn primary small" disabled={!ready || working}>{busy ? "Adding…" : made ? "Send the pages again" : "Add it"}</button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => (made ? void openWithout(made) : onCancel())}>{made ? "Open it without them" : "Cancel"}</button>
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
  /** The tab open (HW5): at first the assignment itself, or its questions once one is worked. */
  const [tab, setTab] = useState<"document" | "questions">("questions");
  const hasDocument = !!a && (a.pdf || a.pages > 0);
  const shown = hasDocument ? tab : "questions";
  /** Where each tab was left: they scroll in the same window. */
  const top = useRef<HTMLDivElement>(null);
  const places = useRef({ document: 0, questions: 0 });
  function show(next: "document" | "questions") {
    places.current[shown] = top.current?.closest("dialog")?.scrollTop ?? 0;
    setTab(next);
  }
  useLayoutEffect(() => {
    const window = top.current?.closest("dialog");
    if (window) window.scrollTop = places.current[tab];
  }, [tab]);
  /** Each problem's count of answers that came from the phone (HW3): its card starts over with what is kept. */
  const [remade, setRemade] = useState<Record<string, number>>({});
  const saver = useWorkingSaver(id, setError);
  /** The tutor's conversations (HW2), read with the assignment. */
  const [tutor, setTutor] = useState<Awaited<ReturnType<typeof api.homeworkTutor>> | null>(null);
  useEffect(() => {
    api.getAssignment(id).then((got) => {
      setA(got);
      setTab(got.worked ? "questions" : "document");
    }).catch((e: Error) => setError(e.message));
    api.homeworkTutor(id).then(setTutor).catch((e: Error) => setError(e.message));
  }, [id]);

  async function saveSplit(questions: Question[]) {
    setBusy(true);
    try {
      setA(await api.updateAssignment(id, { questions: questions.map((q) => ({ ...(q.key ? { key: q.key } : {}), ...(q.also ? { also: q.also } : {}), working: q.working, label: q.label.trim() || "?", prompt: q.prompt.trim() })) }));
      // The conversations follow their questions, under their new keys.
      setTutor(await api.homeworkTutor(id));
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
  const work = (i: number, text: string) => {
    setA((now) => now && { ...now, questionList: now.questionList.map((x, j) => (j === i ? { ...x, working: text } : x)) });
    saver.later(i, text);
  };
  // Only the cards whose answers changed: what is typed on the others stays.
  const reload = () => void api.getAssignment(id).then((next) => {
    const was = new Map(a.items?.map((x) => [x?.id, JSON.stringify(x?.attempts)]));
    setA(next);
    setRemade((n) => Object.fromEntries((next.items ?? []).flatMap((x) => (x ? [[x.id, (n[x.id] ?? 0) + (was.get(x.id) === JSON.stringify(x.attempts) ? 0 : 1)]] : []))));
  }).catch((e: Error) => setError(e.message));
  return (
    <PhoneAnswers target={a.handedInAt ? null : `/api/assignments/${id}`} onGraded={reload} label="Work on my phone" what={a.made ? "It opens these problems in your phone's browser. What you submit there is kept here, to hand in." : "It opens these questions in your phone's browser. Working you write there, or a photo of it, shows beside its question here."}>
    {(phoneButton) => (
    <div className="panel homework assignment" ref={top}>
      <div className="head-row">
        <button type="button" className="btn ghost small" onClick={onBack}>← Homework</button>
        {!editing && shown === "questions" && phoneButton}
      </div>
      <h2>{a.title}</h2>
      <p className="hint">{[a.handedInAt ? "Handed in" : dueLine(a.due), a.lesson, !a.handedInAt && (a.made ? "To hand in here" : a.graded && "To hand in")].filter(Boolean).join(" · ")}</p>
      {tutor?.refused && <p className="alert muted-alert">{tutor.refused}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {hasDocument && (
        <div className="segmented homework-tabs" role="tablist" aria-label="The assignment and its questions">
          <button type="button" role="tab" aria-selected={shown === "document"} className={shown === "document" ? "active" : ""} onClick={() => show("document")}>Assignment</button>
          <button type="button" role="tab" aria-selected={shown === "questions"} className={shown === "questions" ? "active" : ""} onClick={() => show("questions")}>Questions ({a.questions})</button>
        </div>
      )}
      {hasDocument && (
        <div className="homework-pages" role="tabpanel" aria-label="Assignment" hidden={shown !== "document"}>
          {a.pdf && <PdfPages src={api.assignmentPdfUrl(a.id)} title={a.title} startPage={null} find={null} onSelect={() => {}} onPage={() => {}} onShowText={() => show("questions")} />}
          {Array.from({ length: a.pages }, (_, i) => <img key={i} src={api.assignmentPageUrl(a.id, i)} alt={`Page ${i + 1} of the assignment`} loading="lazy" />)}
        </div>
      )}
      <div className="homework-tab" {...(hasDocument ? { role: "tabpanel", "aria-label": "Questions" } : {})} hidden={shown !== "questions"}>
      {a.intro && <MathText className="homework-intro" text={a.intro} />}
      {a.made && (
        <>
          <MadeProblems
            assignment={a}
            remade={remade}
            tutor={tutor}
            onItem={(item) => setA((now) => now && { ...now, items: now.items?.map((x) => (x?.id === item.id ? { ...x, ...item } : x)) ?? [] })}
            onHandedIn={setA}
            onKept={(key, kept) => setTutor((t) => t && { ...t, turns: Object.fromEntries(Object.entries(t.turns).filter(([k]) => k !== key)), messages: [...t.messages.filter((m) => m.key !== key), ...kept] })}
            onError={setError}
          />
          <div className="actions">
            <ConfirmButton key={a.id} className="btn ghost small" ask="Delete this assignment?" yes="Delete it" onConfirm={() => void api.deleteAssignment(a.id).then(onBack, (e: Error) => setError(e.message))}>
              Delete
            </ConfirmButton>
          </div>
        </>
      )}
      {editing && (
        <div className="homework-split">
          <p className="hint">Fix how the questions were split: edit one, join it to the next, or remove it. Your working and the tutor's conversation stay with their question, also when two are joined.</p>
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
      )}
      {/* Kept on the page while the split is corrected: a tutor's reply under way isn't lost. */}
      {!a.made && (
      <div hidden={!!editing} className="homework-work">
          {tutor && !tutor.refused && <p className="hint">Submit an answer to see how it went and where it goes wrong, never the solution. The grader is a model and can be mistaken. This doesn't count toward mastery.</p>}
          <ol className="homework-questions" role="list">
            {a.questionList.map((q, i) => (
              <li key={`${i}:${q.label}`}>
                <div className="homework-question">
                  <strong className="homework-number">{q.label}.</strong>
                  <GradedQuestion text={q.prompt} />
                </div>
                <WorkedAnswer
                  value={q.working}
                  rows={5}
                  max={api.MAX_ASSIGNMENT_WORKING}
                  label={`Your working for question ${q.label}`}
                  placeholder="Your working and answer"
                  onChange={(text) => work(i, text)}
                  above={q.key && <PhoneDraft k={q.key} current={q.working} submits={false} onUse={(text) => work(i, text)} onPhoto={(text) => {
                    const all = [q.working.trimEnd(), text].filter(Boolean).join("\n\n");
                    if (all.length > api.MAX_ASSIGNMENT_WORKING) return false;
                    work(i, all);
                  }} />}
                />
                {q.key && tutor && !tutor.refused && <HomeworkGrade assignment={id} k={q.key} working={q.working} grade={q.grade ?? null} onGraded={(grade) => setA((now) => now && { ...now, questionList: now.questionList.map((x) => (x.key === q.key ? { ...x, grade } : x)) })} />}
                {q.key && (
                  <div className="actions homework-help">
                    <AskOnPhone k={q.key} />
                    {tutor && !tutor.refused && (
                      <HomeworkTutor
                        key={q.key}
                        assignment={id}
                        k={q.key}
                        label={q.label}
                        working={() => q.working}
                        initial={tutor.messages.filter((m) => m.key === q.key)}
                        turn={tutor.turns[q.key] ?? null}
                        onKept={(kept) => setTutor((t) => t && { ...t, turns: Object.fromEntries(Object.entries(t.turns).filter(([k]) => k !== q.key)), messages: [...t.messages.filter((m) => m.key !== q.key), ...kept] })}
                      />
                    )}
                  </div>
                )}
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
      </div>
      )}
      </div>
    </div>
    )}
    </PhoneAnswers>
  );
}
