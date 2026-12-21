import { useEffect, useRef, useState } from "react";
import type { Estimate } from "../api.ts";
import { base64 } from "./encoding.ts";
import { linkId, linkKey } from "./link.ts";
import { LinkError, idle, send } from "./send.ts";
import { NOTE_PAGE, shrink } from "./shrink.ts";
import { scrollToQuestion, typingElsewhere } from "./asked.ts";
import { KeptStills } from "./stills.ts";
import type { Asked, Draft, Opened, Photo, Question } from "./types.ts";

/** Everything the page holds, and what it can do with a question: answer it, take its photo, read or submit that photo. */
export type PhoneState = ReturnType<typeof usePhone>;

export function usePhone() {
  const key = useRef(linkKey());
  /** The pictures sent before, which the computer then names only (FE4). */
  const stills = useRef(new KeptStills());
  const [lesson, setLesson] = useState<{ title: string; questions: Question[] } | null>(null);
  /** What a model's grading of one answer costs (shown by Submit where a model grades). */
  const [cost, setCost] = useState<Estimate | null>(null);
  const [sent, setSent] = useState<Map<string, Draft>>(new Map());
  const [texts, setTexts] = useState<Record<string, string>>({});
  /** Which questions have a photo on the computer. */
  const [photos, setPhotos] = useState<Set<string>>(new Set());
  /** Whether a photo can be read here (PH5), and what a reading costs. */
  const [canRead, setCanRead] = useState(false);
  const [readCost, setReadCost] = useState<Estimate | null>(null);
  const [photoCost, setPhotoCost] = useState<Estimate | null>(null);
  /** Each question's photo as taken on this phone, to check what was read against; and which answers were read from one. */
  const [shots, setShots] = useState<Record<string, string>>({});
  const [readFrom, setReadFrom] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  /** The question the computer asked for (PH12), and whether it was asked while typing elsewhere (so not scrolled to yet). */
  const [asked, setAsked] = useState<Asked | null>(null);
  const [waiting, setWaiting] = useState(false);
  const scrolledFor = useRef(0);
  /** Asking the lesson's tutor about a photo of their work (PT1): whether it can be, what a reply costs, and the last asked. */
  const [canAskTutor, setCanAskTutor] = useState(false);
  const [tutorCost, setTutorCost] = useState<Estimate | null>(null);
  const [tutorGraded, setTutorGraded] = useState(false);
  const [tutorAsked, setTutorAsked] = useState<{ shot: string; question: string; reply: string | null } | null>(null);
  /** Keeping photos of their notes in the notebook (PT2): whether it can be, and the note this phone is adding pages to. */
  const [canNote, setCanNote] = useState(false);
  const [noting, setNoting] = useState<{ noteId: number; pages: number; title: string; restarted?: boolean } | null>(null);

  /** Photographing an assignment's pages (HW1c): how many were sent; null on any other link. */
  const [pagesSent, setPagesSent] = useState<number | null>(null);
  const [homework, setHomework] = useState(false);

  const fail = (e: unknown) => {
    if (!(e instanceof LinkError)) return setError((e as Error).message);
    // The link is over: its key is of no more use, and isn't kept on this phone.
    try {
      localStorage.removeItem(`om-phone-key:${linkId}`);
    } catch {
      // Nothing was kept.
    }
    setEnded(e.message);
  };
  const took = (drafts: Draft[]) => setSent(new Map(drafts.map((d) => [d.key, d])));
  /** The photos the computer has, as it lists them. */
  const hasPhotos = (list: Photo[]) => setPhotos(new Set(list.map((p) => p.key)));
  /** The lesson as the computer has it now: its questions, what they cost, and what was sent. */
  const show = (r: Opened) => {
    setLesson({ title: r.title, questions: stills.current.fill(r.questions) });
    if (r.cost) setCost(r.cost);
    setCanRead(!!r.read);
    if (r.readCost) setReadCost(r.readCost);
    if (r.photoCost) setPhotoCost(r.photoCost);
    took(r.drafts);
    hasPhotos(r.photos ?? []);
    setAsked(r.asked ?? null);
    setCanAskTutor(!!r.tutor);
    if (r.tutorCost) setTutorCost(r.tutorCost);
    setTutorGraded(!!r.tutorGraded);
    setCanNote(!!r.notes);
    setPagesSent(r.pages ?? null);
    setHomework(!!r.homework);
  };
  // A question newly asked from the computer is scrolled to, once (the next look brings the same one).
  useEffect(() => {
    if (!asked || asked.n === scrolledFor.current) return;
    scrolledFor.current = asked.n;
    if (typingElsewhere(asked.key)) setWaiting(true);
    else {
      setWaiting(false);
      scrollToQuestion(asked.key);
    }
  }, [asked, lesson]);
  /** Go to the asked question, when it wasn't scrolled to because something else was being typed. */
  const goToAsked = () => {
    setWaiting(false);
    if (asked) scrollToQuestion(asked.key);
  };
  /** How a question went, shown on it; with no result in the reply, the one it had stays. */
  const graded = (q: Question, result: Question["result"] | undefined) =>
    setLesson((l) => (l ? { ...l, questions: l.questions.map((x) => (x.key === q.key ? { ...x, result: result ?? x.result } : x)) } : l));
  /** The answer in the box is no longer one read from the question's photo. */
  const notReadFrom = (q: Question) =>
    setReadFrom((s) => {
      const next = new Set(s);
      next.delete(q.key);
      return next;
    });
  // Kept on this phone to show beside what is read from it; a new photo, or none, replaces it, and what was read
  // from the old one is no longer said to be from the photo shown.
  const keepShot = (q: Question, bytes: Uint8Array | null) => {
    const old = shots[q.key];
    if (old) URL.revokeObjectURL(old);
    const made = bytes ? URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" })) : null;
    setShots((s) => {
      const next = { ...s };
      if (made) next[q.key] = made;
      else delete next[q.key];
      return next;
    });
    notReadFrom(q);
  };

  useEffect(() => {
    if (!key.current) return;
    const read = () => send<Opened>(key.current!, { op: "open", has: stills.current.names() }).then(show);
    // Looked at again every little while (and when the page comes back into view), so a question graded on
    // the computer shows how it went here. Not while something is being sent: that goes first.
    const look = () => {
      if (document.visibilityState === "visible" && idle()) read().catch((e) => e instanceof LinkError && fail(e));
    };
    // Every few seconds, so a question asked from the computer arrives soon (PH12).
    const again = setInterval(look, 3000);
    document.addEventListener("visibilitychange", look);
    send<Opened>(key.current, { op: "open" })
      .then((r) => {
        show(r);
        // What was sent before is shown again, to go on from.
        setTexts((t) => ({ ...Object.fromEntries(r.drafts.map((d) => [d.key, d.text])), ...t }));
      })
      .catch(fail);
    return () => {
      clearInterval(again);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);

  async function answer(q: Question, text = texts[q.key] ?? "") {
    if (busy || !key.current) return;
    setBusy(q.key);
    setError(null);
    try {
      if (q.gradable) {
        // Submit (PH4): graded now, as on the computer; how it went shows here and there.
        const r = await send<{ result?: Question["result"]; photos?: Photo[] }>(key.current, { op: "submit", key: q.key, text });
        graded(q, r.result);
        // A photo read here is done with once its answer is sent.
        if (r.photos) hasPhotos(r.photos);
      } else {
        const r = await send<{ drafts: Draft[]; photos?: Photo[] }>(key.current, { op: "answer", key: q.key, text });
        took(r.drafts);
        if (r.photos) hasPhotos(r.photos);
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  /** A photo of handwritten work for a question: made smaller here, then sent. With no file, the one sent is taken back. */
  async function photo(q: Question, file: File | null) {
    if (busy || !key.current) return;
    setBusy(q.key);
    setError(null);
    try {
      const bytes = file ? await shrink(file) : null;
      const r = await send<{ photos?: Photo[]; error?: string }>(key.current, { op: "photo", key: q.key, data: bytes ? base64(bytes) : null });
      hasPhotos(r.photos ?? []);
      keepShot(q, bytes);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  /** Submit the photo as it is (PH9): the grader's model reads it and grades it in one call; how it went shows here and there. */
  async function submitPhoto(q: Question) {
    if (busy || !key.current) return;
    setBusy(q.key);
    setError(null);
    try {
      const r = await send<{ result?: Question["result"]; photos?: Photo[] }>(key.current, { op: "submit", key: q.key, photo: true });
      graded(q, r.result);
      // The photo is done with once graded.
      if (r.photos) hasPhotos(r.photos);
      notReadFrom(q);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  /** Read the question's photo into its answer box (PH5): one model call; nothing is graded until Submit. */
  async function readPhoto(q: Question) {
    if (busy || !key.current) return;
    setBusy(q.key);
    setError(null);
    try {
      const r = await send<{ text: string }>(key.current, { op: "read", key: q.key });
      setTexts((t) => ({ ...t, [q.key]: r.text }));
      setReadFrom((s) => new Set(s).add(q.key));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  /**
   * Show a photo of their work to the lesson's tutor, with a question (PT1): asked as in the tutor on the computer,
   * where the reply shows as it is written; here once it is.
   */
  async function askTutor(file: File, question: string, graded: boolean): Promise<boolean> {
    if (busy || !key.current) return false;
    setBusy("tutor");
    setError(null);
    let shot: string | null = null;
    try {
      const bytes = await shrink(file);
      shot = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
      setTutorAsked((was) => {
        if (was) URL.revokeObjectURL(was.shot);
        return { shot: shot!, question, reply: null };
      });
      const r = await send<{ reply: string }>(key.current, { op: "tutor", data: base64(bytes), text: question, ...(graded ? { graded: true } : {}) });
      setTutorAsked((was) => (was && was.shot === shot ? { ...was, reply: r.reply } : was));
      return true;
    } catch (e) {
      // Not answered here (the computer may still answer it): the photo and the question stay, to ask again.
      setTutorAsked((was) => (was && was.shot === shot ? null : was));
      if (shot) URL.revokeObjectURL(shot);
      fail(e);
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** Keep a photo of their notes (PT2): a new note, or one more page of the note being added to (`more`). */
  async function addNote(file: File, title: string, more: boolean): Promise<boolean> {
    if (busy || !key.current) return false;
    setBusy("note");
    setError(null);
    try {
      const bytes = await shrink(file, NOTE_PAGE);
      const r = await send<{ noteId: number; pages: number }>(key.current, { op: "note", data: base64(bytes), ...(more && noting ? { noteId: noting.noteId } : { title }) });
      // A note deleted on the computer since: the page started a new one, unnamed.
      const restarted = more && !!noting && r.noteId !== noting.noteId;
      setNoting({ noteId: r.noteId, pages: r.pages, title: restarted ? "" : more && noting ? noting.title : title, restarted });
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** Send the next page of the assignment being added on the computer (HW1c). */
  async function sendPage(file: File): Promise<boolean> {
    if (busy || !key.current) return false;
    setBusy("page");
    setError(null);
    try {
      const r = await send<{ pages: number }>(key.current, { op: "page", data: base64(await shrink(file)) });
      setPagesSent(r.pages);
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(null);
    }
  }

  return {
    pagesSent,
    sendPage,
    homework,
    canNote,
    noting,
    addNote,
    /** Done with that note: the next photo starts a new one. */
    newNote: () => setNoting(null),
    canAskTutor,
    tutorCost,
    tutorGraded,
    tutorAsked,
    askTutor,
    /** Whether the link came with its key: without one there is nothing to open. */
    linked: !!key.current,
    lesson,
    cost,
    sent,
    texts,
    setTexts,
    photos,
    canRead,
    readCost,
    photoCost,
    shots,
    readFrom,
    busy,
    error,
    ended,
    asked: asked?.key ?? null,
    waiting: waiting && !!asked,
    goToAsked,
    answer,
    photo,
    submitPhoto,
    readPhoto,
  };
}
