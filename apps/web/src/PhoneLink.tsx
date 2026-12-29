import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LuSmartphone } from "react-icons/lu";
import * as api from "./api.ts";
import type { PhoneDraft as Draft, PhoneLink as Link, PhonePhoto as Photo, PhoneSees } from "./api.ts";
import { ActionCost, useActionEstimates } from "./CostEstimate.tsx";
import { base64 } from "./phone/encoding.ts";

/** What the phone has sent for this lesson, by the answer box each belongs to: typed drafts, and photos of handwritten work. */
type Sent = Awaited<ReturnType<typeof api.discardPhonePhoto>>;
const Drafts = createContext<{
  target: string | null;
  drafts: ReadonlyMap<string, Draft>;
  photos: ReadonlyMap<string, Photo>;
  took: (target: string, status: Sent) => void;
  /** What a photo can be used for here (PH9). */
  sees: PhoneSees;
  /** A photo's reading was put in its question's answer box (PH10). */
  used: (key: string, at: string) => void;
  /** A question's answer was submitted here: the photo whose reading is in its box is done with (PH10). */
  submitted: (key: string) => void;
  /** The question asked of the phone, until it is answered there (PH12); and asking for one. */
  asked: string | null;
  ask: (key: string) => void;
}>({ target: null, drafts: new Map(), photos: new Map(), took: () => {}, sees: { read: true, grade: false }, used: () => {}, submitted: () => {}, asked: null, ask: () => {} });

/**
 * On my phone (PH12): answer this one question on the phone. With no phone link open, it opens one (its QR code shows)
 * at this question; with one open, the phone scrolls to it. Nothing about the question goes into the link's address.
 */
export function AskOnPhone({ k }: { /** The question's key, as its `PhoneDraft` has it. */ k: string }) {
  const { target, asked, ask } = useContext(Drafts);
  if (!target) return null;
  const waiting = asked === k;
  return (
    <button type="button" className={`btn ${waiting ? "secondary" : "ghost"} small ask-phone`} onClick={() => ask(k)} title={waiting ? "Send it to your phone again" : "Do this question on your phone"}>
      <LuSmartphone aria-hidden="true" />
      {waiting ? "Waiting for your phone…" : "On my phone"}
    </button>
  );
}

/**
 * Call once a question's answer is submitted on this page (PH10): a phone photo whose reading was put in the box stays
 * beside it until then, and is forgotten then, as on the phone. A photo not read into the box, or taken again since, stays.
 */
export function usePhotoSubmitted(): (key: string) => void {
  return useContext(Drafts).submitted;
}

/**
 * A photo of handwritten work sent from the phone (PH2): shown beside what was read from it, for
 * the learner to check and correct before it becomes their answer. Reading it is one model call
 * (its cost is by the button). It stays until the answer is submitted (PH10), or it isn't wanted.
 */
function PhonePhoto({ target, photo, onUse, took, sees, gradable, markUsed, submits }: { /** The box is submitted (a homework box isn't, HW1c): the photo stays until then; otherwise until it is used. */ submits: boolean; /** Its reading was put in the box (PH10). */ markUsed: (key: string, at: string) => void; target: string; photo: Photo; /** False: it doesn't fit in the box. */ onUse: (text: string) => void | false; /** What the phone has sent, after this photo was forgotten. */  took: (status: Awaited<ReturnType<typeof api.discardPhonePhoto>>) => void; sees: PhoneSees; /** The question can be graded from a photo (PH9). */ gradable: boolean }) {
  const costs = useActionEstimates();
  const [read, setRead] = useState<string | null>(null);
  /** The photo whose reading is in the answer box (PH10). */
  const [used, setUsed] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A new photo for the question starts over; a reading still on its way is for the old one.
  const shown = useRef(photo.at);
  shown.current = photo.at;
  useEffect(() => {
    setRead(null);
    setError(null);
  }, [photo.at]);
  async function reading() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const asked = photo.at;
    try {
      const r = await api.readPhonePhoto(target, photo.key);
      if (shown.current === asked && (r.at === null || r.at === asked)) setRead(r.text);
    } catch (e) {
      if (shown.current === asked) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  /** Graded from the photo as it is (PH9): the page reads the grade again once the gateway says so. */
  async function submitting() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      took((await api.submitPhonePhoto(target, photo.key)).status);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const graded = gradable && sees.grade;
  async function done(text: string | null) {
    // Used: in the answer box, and the photo stays beside it until the answer is submitted (PH10).
    if (text !== null && !submits) {
      if (onUse(text) === false) return setError("With this, the box would hold more than it can. Shorten one of them first.");
      // In the box: not to be added again while the photo is being forgotten.
      setRead(null);
    } else if (text !== null) {
      onUse(text);
      setRead(null);
      setUsed(photo.at);
      markUsed(photo.key, photo.at);
      return;
    }
    // Only the photo that was shown here: one taken again meanwhile stays, to be looked at.
    const now = await api.discardPhonePhoto(target, photo.key, photo.at).catch(() => null);
    if (now) took(now);
  }
  return (
    <div className="phone-draft phone-photo" role="status">
      <span className="hint">A photo from your phone, {new Date(photo.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
      <button type="button" className={`phone-photo-view ${large ? "large" : ""}`} title={large ? "Show it smaller" : "Show it larger"} onClick={() => setLarge((l) => !l)}>
        <img src={api.phonePhotoUrl(target, photo.key, photo.at)} alt="Your handwritten work" />
      </button>
      {used === photo.at && read === null ? (
        <span className="phone-photo-actions">
          <span className="hint">What was read from it is in your answer box. The photo stays here until you submit.</span>
          <button type="button" className="link" disabled={busy} onClick={() => void done(null)}>Discard the photo</button>
        </span>
      ) : read === null ? (
        <>
          <span className="phone-photo-actions">
            {/* Two ways (PH9): graded as it is, in one call; or read into text, checked, then submitted. Each only by a model that can see it. */}
            {graded && (
              <>
                <button type="button" className="btn small" disabled={busy} onClick={() => void submitting()}>{busy ? "Grading…" : "Submit the photo"}</button>
                <ActionCost estimate={costs?.gradePhoto} />
              </>
            )}
            {sees.read && (
              <>
                <button type="button" className="btn secondary small" disabled={busy} onClick={() => void reading()}>{busy ? "Reading…" : "Read my handwriting"}</button>
                <ActionCost estimate={costs?.handwriting} />
              </>
            )}
            <button type="button" className="link" disabled={busy} onClick={() => void done(null)}>Discard the photo</button>
          </span>
          <span className="hint">
            {graded && sees.read
              ? "Submit the photo grades it as it is: your grader's model reads it and grades it in one step, and what it read is kept as your answer. Or read it into text first, to check and correct before you submit."
              : graded
                ? "Submit the photo grades it as it is: your grader's model reads it and grades it in one step, and what it read is kept as your answer. (Your tutor's model can't see pictures, so it can't read it into text for you.)"
                : sees.read
                  ? `The photo goes to your tutor's model, which copies it into text and formulas as written, mistakes included, for you to check. Nothing is graded${submits ? " yet" : ""}.`
                  : "Your models can't see pictures, so this photo can't be read or graded here. Type it in the box, or choose a model that can see pictures in Settings."}
          </span>
        </>
      ) : (
        <>
          <label className="field">
            <span>What was read. Correct anything it got wrong:</span>
            <textarea rows={6} value={read} maxLength={6000} onChange={(e) => setRead(e.target.value)} />
          </label>
          <span className="phone-photo-actions">
            <button type="button" className="btn small" disabled={!read.trim()} onClick={() => void done(read)}>{submits ? "Use this as my answer" : "Add it to my working"}</button>
            <button type="button" className="link" disabled={busy || !sees.read} onClick={() => void reading()}>{busy ? "Reading…" : "Read it again"}</button>
            <ActionCost estimate={costs?.handwriting} />
            <button type="button" className="link" onClick={() => void done(null)}>Discard the photo</button>
          </span>
          <span className="hint">{submits ? "Using it puts it in the answer box; the photo stays here until you submit the answer yourself." : "It goes after what is in the box, and the photo is forgotten."}</span>
        </>
      )}
      {error && <span className="error-text" role="alert">{error}</span>}
    </div>
  );
}

/**
 * Beside an answer box: the answer typed on the phone for that question (PH1), with a button to put
 * it in the box. It is a draft: nothing is graded until the learner submits it here.
 */
export function PhoneDraft({ k, current, onUse, describe, photoGradable = false, onPhoto = onUse, submits = true }: { /** What a photo says, used: into the box in place of what is there, unless said (HW1c: after it). */ onPhoto?: (text: string) => void | false; /** The box is submitted; a homework box is only written in (HW1c). */ submits?: boolean; k: string; /** What the box holds now. */ current: string; onUse: (text: string) => void; /** How a choice or an order reads (the phone sends option numbers). */ describe?: (text: string) => string; /** Its photo can be graded as it is (PH9): a written check question, or a worked problem. */ photoGradable?: boolean }) {
  const all = useContext(Drafts);
  const draft = all.drafts.get(k);
  const photo = all.photos.get(k);
  const id = all.target;
  /** Used here (HW1c): with no Submit to end it, a draft used is forgotten, not offered again as the box is written in. */
  const [done, setDone] = useState<string | null>(null);
  const use = (d: Draft) => {
    onUse(d.text);
    if (submits || !id) return;
    setDone(d.at);
    void api.discardPhoneDraft(id, k, d.at).then((status) => all.took(id, status), () => {});
  };
  const typed = !draft || draft.text === current || (!submits && done === draft.at) ? null : (
    <div className="phone-draft" role="status">
      <span className="hint">From your phone, {new Date(draft.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
      <blockquote>{(() => {
        const shown = describe ? describe(draft.text) : draft.text;
        return shown.length > 400 ? `${shown.slice(0, 400)}…` : shown;
      })()}</blockquote>
      <button type="button" className="btn secondary small" onClick={() => use(draft)}>{current.trim() ? `Replace my ${submits ? "answer" : "working"} with it` : "Use it"}</button>
    </div>
  );
  // Both, when the phone sent both for the question.
  return (
    <>
      {photo && id && <PhonePhoto target={id} photo={photo} submits={submits} onUse={onPhoto} took={(status) => all.took(id, status)} sees={all.sees} gradable={photoGradable} markUsed={all.used} />}
      {typed}
    </>
  );
}

/**
 * The pages of an assignment photographed on the phone (HW1c), handed on one at a time in the order they were taken,
 * while there is room; each is forgotten by the link once it is here.
 */
export function PhonePages({ room, full, onPage }: { room: number; /** It has as many pages as it keeps. */ full: boolean; onPage: (jpeg: string) => void }) {
  const { target, photos, took } = useContext(Drafts);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const taking = useRef(false);
  const roomNow = useRef(room);
  roomNow.current = room;
  /** Those handed on: one listed again (the link not told in time) is only forgotten. */
  const taken = useRef(new Set<string>());
  const [photo] = photos.values();
  useEffect(() => {
    if (!target || !photo || taking.current) return;
    const id = `${photo.key}@${photo.at}`;
    if (!taken.current.has(id) && room <= 0) return;
    taking.current = true;
    void (async () => {
      try {
        if (!taken.current.has(id)) {
          const jpeg = base64(await api.phonePhotoBytes(target, photo.key, photo.at));
          // The form went, or filled, meanwhile: the page stays on the link.
          if (!live.current || roomNow.current <= 0) return;
          taken.current.add(id);
          onPage(jpeg);
        }
        took(target, await api.discardPhonePhoto(target, photo.key, photo.at));
      } catch {
        // Looked at again with the link's next status.
      } finally {
        taking.current = false;
      }
    })();
  });
  if (!full || !photos.size) return null;
  return <span className="hint" role="status">{photos.size === 1 ? "Another page from your phone is" : `${photos.size} more pages from your phone are`} waiting, and this assignment has as many as it keeps. Remove some to make room, or they are left out when you add it.</span>;
}

/** The QR code: dark squares on white whatever the theme, with the quiet border scanners need. */
function Qr({ modules }: { modules: boolean[][] }) {
  const n = modules.length;
  const path = modules.flatMap((row, r) => row.flatMap((dark, c) => (dark ? [`M${c + 4} ${r + 4}h1v1h-1z`] : []))).join("");
  return (
    <svg className="phone-qr" viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label="QR code to open these questions on your phone" shapeRendering="crispEdges">
      <rect width={n + 8} height={n + 8} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/**
 * Shown before a phone link is made (D78, D210; finding 4 of the security audit): the phone page and its script travel over
 * plain HTTP on the local network, whatever the learner sends.
 */
export const PHONE_WARNING = {
  title: "Only make a phone link on a network you trust.",
  why: "Your answers are encrypted, but the phone page and its script come over plain HTTP on the local network. Someone who can change traffic on that network could change the script and read the link's key, then see or change your answers. Use a network you trust, like your home Wi-Fi, not public or shared Wi-Fi.",
};

/** The warning shown before a phone link is made, with its reason. */
export function PhoneWarning({ titleId, whyId }: { titleId?: string; whyId?: string } = {}) {
  return (
    <>
      <p id={titleId}>
        <strong>{PHONE_WARNING.title}</strong>
      </p>
      <p id={whyId} className="hint">
        {PHONE_WARNING.why}
      </p>
    </>
  );
}

/**
 * Answer on my phone (PH1, D78): a button in a lesson that opens a link for this lesson's
 * questions and shows its QR code. While the link is open, what the phone sends is read every
 * couple of seconds and offered beside each answer box (through `PhoneDraft`).
 */
export function PhoneAnswers({ target, children, onGraded, onTutorAsked, onNoted, label = "Answer on my phone", what }: {
  /** What the button says, and what the link is for, where it isn't a page of questions to answer (HW1c). */
  label?: string;
  what?: string;
  /** The page's address (a lesson's, a practice page's, a worksheet's: see `api.phonePath`), or null when there is nothing to answer. */
  target: string | null;
  children: (button: ReactNode) => ReactNode;
  /** An answer submitted on the phone was graded: the page is read again (PH4). */
  onGraded?: () => void;
  /** The phone asked the lesson's tutor about a photo (PT1): the tutor's reply is followed. */
  /** (Beside practice or a worksheet, PT1b: with the turns asked since, that page's tutor not keeping them.) */
  onTutorAsked?: (turns: { question: string; reply: string }[]) => void;
  /** The phone kept a photo in the notebook (PT2): the note it went to. */
  onNoted?: (noteId: number) => void;
}) {
  const [link, setLink] = useState<Link | null>(null);
  const [status, setStatus] = useState<{ connected: boolean; drafts: Draft[]; photos: Photo[]; asked?: string | null } | null>(null);
  /** What a photo can be used for here (PH9), as the gateway last said. */
  const [sees, setSees] = useState<PhoneSees>({ read: true, grade: false });
  const [shown, setShown] = useState(false);
  /** How many answers the phone had graded, as last seen: a link starts from none, one picked up again from its own count. */
  const gradedRef = useRef(0);
  const onGradedRef = useRef(onGraded);
  onGradedRef.current = onGraded;
  /** How many questions the phone had put to the tutor, as last seen (PT1). */
  const tutorRef = useRef(0);
  const onTutorRef = useRef(onTutorAsked);
  onTutorRef.current = onTutorAsked;
  /** The turns of the open link already handed on (PT1b): only newer ones are. A link picked up again starts from its own. */
  const turnsRef = useRef(0);
  /** How many photos the phone had kept in the notebook, as last seen (PT2). */
  const notedRef = useRef(0);
  const onNotedRef = useRef(onNoted);
  onNotedRef.current = onNoted;
  /** The page shown now: a reply that comes back after it changed is for the old one (PH12). */
  const targetRef = useRef(target);
  targetRef.current = target;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A new link waiting for the learner to confirm the warning, and the question it was asked for (PH12), if any. */
  const [pending, setPending] = useState<{ ask?: string } | null>(null);
  const warningTitleId = useId();
  const warningWhyId = useId();

  // A link opened earlier for this lesson (the page was reloaded) is picked up again; its code can't be shown again, but its drafts are.
  useEffect(() => {
    let live = true;
    setLink(null);
    setStatus(null);
    setShown(false);
    setError(null);
    setPending(null);
    if (!target) return;
    api
      .phoneStatus(target)
      .then((s) => {
        if (!live || !s.open) return;
        gradedRef.current = s.graded ?? 0;
        tutorRef.current = s.tutorAsks ?? 0;
        turnsRef.current = s.tutorTurns?.length ?? 0;
        notedRef.current = s.noted ?? 0;
        setStatus({ connected: s.connected, drafts: s.drafts, photos: s.photos ?? [], asked: s.asked ?? null });
        if (s.sees) setSees(s.sees);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [target]);
  const open = status !== null;
  useEffect(() => {
    if (!open || !target) return;
    // An answer still on its way when the lesson changes, or the link is stopped, isn't for what is shown now.
    let live = true;
    const t = setInterval(() => {
      api
        .phoneStatus(target)
        .then((s) => {
          if (!live) return;
          // The phone had an answer graded since last time: the lesson shows it.
          if (s.open && (s.graded ?? 0) !== gradedRef.current) {
            gradedRef.current = s.graded ?? 0;
            onGradedRef.current?.();
          }
          // The phone asked the tutor since (PT1): its turn is followed here.
          if (s.open && (s.tutorAsks ?? 0) !== tutorRef.current) {
            tutorRef.current = s.tutorAsks ?? 0;
            const turns = s.tutorTurns ?? [];
            onTutorRef.current?.(turns.slice(turnsRef.current));
            turnsRef.current = turns.length;
          }
          // The phone kept a photo in the notebook since (PT2): its note is opened, read again with the page.
          if (s.open && (s.noted ?? 0) !== notedRef.current) {
            notedRef.current = s.noted ?? 0;
            if (s.lastNote != null) onNotedRef.current?.(s.lastNote);
          }
          if (s.open) {
            setStatus({ connected: s.connected, drafts: s.drafts, photos: s.photos ?? [], asked: s.asked ?? null });
            if (s.sees) setSees(s.sees);
          } else {
            // It ended (it ran out, or the lesson did): the panel with its code goes too.
            setStatus(null);
            setLink(null);
            setShown(false);
            setError(null);
            setPending(null);
          }
        })
        .catch(() => {});
    }, 2500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [open, target]);

  /** Open the panel on the warning, which alone makes a new link. */
  function warn(ask?: string) {
    setError(null);
    setPending({ ...(ask === undefined ? {} : { ask }) });
    setShown(true);
  }
  /** Open a link, at a question when one was asked for (PH12), once the warning was accepted. */
  async function start(ask?: string) {
    if (busy || !target) return;
    setBusy(true);
    setError(null);
    try {
      setLink(await api.openPhoneLink(target, ask));
      setPending(null);
      gradedRef.current = 0;
      tutorRef.current = 0;
      turnsRef.current = 0;
      notedRef.current = 0;
      setStatus({ connected: false, drafts: [], photos: [], asked: ask ?? null });
      setShown(true);
    } catch (e) {
      setError((e as Error).message);
      setShown(true);
    } finally {
      setBusy(false);
    }
  }
  /** Close the warning without making a link. */
  function cancelWarning() {
    setPending(null);
    setError(null);
    setShown(false);
  }
  async function stop() {
    setError(null);
    if (target) await api.closePhoneLink(target).catch(() => {});
    setLink(null);
    setStatus(null);
    setPending(null);
    setShown(false);
  }

  const drafts = new Map((status?.drafts ?? []).map((d) => [d.key, d]));
  const photos = new Map((status?.photos ?? []).map((p) => [p.key, p]));
  /** What the phone has sent, as the computer was just told (a photo was used or discarded): for the lesson shown now only. */
  const took = (forSession: string, now: Sent) => {
    if (forSession === target && now.open) setStatus((s) => ({ connected: now.connected, drafts: now.drafts, photos: now.photos ?? [], asked: s?.asked ?? null }));
  };
  /** Which photo's reading is in each question's box (PH10): that one, and only that one, goes when the answer is submitted. */
  const usedRef = useRef(new Map<string, string>());
  const used = (key: string, at: string) => void usedRef.current.set(key, at);
  /** The answer to a question was submitted here (PH10): the photo read into its box goes (by its time: a photo taken again since stays). */
  const submitted = (key: string) => {
    const at = usedRef.current.get(key);
    usedRef.current.delete(key);
    if (!target || !at) return;
    const forTarget = target;
    void api.discardPhonePhoto(forTarget, key, at).then((now) => took(forTarget, now), () => {});
  };
  /** On my phone (PH12): the phone, once connected, scrolls to this question; with no link yet, a new one is asked for (after the warning). */
  const ask = (key: string) => {
    if (!target) return;
    // No link, or one picked up after a reload with no phone and no code to show: a new one is asked for at this question.
    if (!open || (!link && !status!.connected)) return warn(key);
    // No phone yet: the code is shown again.
    if (!status!.connected) setShown(true);
    setError(null);
    const forTarget = target;
    void api.askPhoneQuestion(forTarget, key).then(
      (now) => {
        if (forTarget === targetRef.current && now.open) setStatus({ connected: now.connected, drafts: now.drafts, photos: now.photos ?? [], asked: now.asked ?? null });
      },
      (e) => {
        if (forTarget !== targetRef.current) return;
        setError((e as Error).message);
        setShown(true);
      },
    );
  };
  const button = !target ? null : (
    <button type="button" className={`btn ${open ? "secondary" : "ghost"} small phone-button`} disabled={busy} onClick={() => (open || error || pending ? setShown((s) => !s) : warn())}>
      <LuSmartphone aria-hidden="true" />
      {open ? (status!.connected ? "Phone connected" : "Waiting for your phone") : label}
    </button>
  );
  const asking = pending !== null;
  const warningShown = asking && !error && !open;
  return (
    <Drafts.Provider value={{ target, drafts, photos, took, sees, used, submitted, asked: status?.asked ?? null, ask }}>
      {children(button)}
      {shown && (
        <div
          className="phone-link panel"
          role={warningShown ? "alertdialog" : "dialog"}
          aria-label={warningShown ? undefined : label}
          aria-labelledby={warningShown ? warningTitleId : undefined}
          aria-describedby={warningShown ? warningWhyId : undefined}
        >
          {/* A question the phone couldn't be asked for, with the link still open (PH12). */}
          {error && open && <p className="error-text" role="alert">{error}</p>}
          {error && !open ? (
            <p className="error-text" role="alert">{error}</p>
          ) : link ? (
            <>
              <Qr modules={link.qr} />
              <p>
                <strong>{status?.connected ? "Your phone is connected." : "Scan this with your phone's camera."}</strong>
              </p>
              <p className="hint">
                {what ? `${what} Both must be on the same Wi-Fi. What you send is encrypted.` : "It opens these questions in the phone's browser; both must be on the same Wi-Fi. What you send is encrypted. An answer you submit there is graded there and shows here too; a photo of your work can be read there or here, or shown to your tutor there, and, in a lesson, kept in your notebook."} The link works on the first phone that opens it, for this page, for 3 hours.
              </p>
            </>
          ) : asking ? (
            <PhoneWarning titleId={warningTitleId} whyId={warningWhyId} />
          ) : (
            <p className="hint">A phone link is open for this page{status?.connected ? ", and your phone is connected" : ""}. To show a new code, stop it and open another.</p>
          )}
          <div className="highlight-note-foot">
            {warningShown ? (
              <>
                <button type="button" className="btn ghost small" disabled={busy} autoFocus onClick={cancelWarning}>Cancel</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => void start(pending.ask)}>Make the link</button>
              </>
            ) : (
              <>
                {open ? (
                  <button type="button" className="btn ghost small" onClick={() => void stop()}>Stop the link</button>
                ) : (
                  <button type="button" className="btn small" disabled={busy} onClick={() => warn(pending?.ask)}>Try again</button>
                )}
                <button type="button" className="btn small" onClick={() => setShown(false)}>{open ? "Hide" : "Close"}</button>
              </>
            )}
          </div>
        </div>
      )}
    </Drafts.Provider>
  );
}
