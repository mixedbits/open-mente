import { useEffect, useRef, useState } from "react";
import { bare } from "./marks.ts";
import { NoteChoices } from "./NoteChoices.tsx";
import type { FrameRect, FromFrame, ToFrame } from "./originalMessages.ts";
import { placeInWindow, readMessage, type WindowPlace } from "./originalPage.ts";

/** A passage of the page with a note on it. `words`: the learner's own, if any. */
export interface PageNote {
  id: number;
  quote: string;
  words: string;
}

/** How long a page may take to say it is ready once it has loaded. */
const READY_WITHIN = 5000;

/** Keys pressed in the frame don't reach the app: pressed again here, for what listens in the window (the find bar). */
function pressInApp(key: "Escape" | "find") {
  if (key === "Escape") return void window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  const onMac = /Mac|iPhone|iPad/.test(navigator.platform);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", metaKey: onMac, ctrlKey: !onMac }));
}

const shortLabel = (note: PageNote) => (note.words || `“${note.quote.trim()}”`).replace(/\s+/g, " ").slice(0, 70);

/**
 * A saved page as it looks (OV3, D135), in a frame with no origin of its own: it can't reach the app, its storage or the
 * network. What it says is checked (`readMessage`) and only ever offers something to click. Give it a `key` that changes
 * with `src`: a frame that loads a second time has gone elsewhere, and is closed.
 */
export function OriginalPage({
  src,
  title,
  notes,
  find,
  onSelect,
  onOpenNote,
  onShowInReader,
}: {
  src: string;
  title: string;
  /** The passages to mark. */
  notes: PageNote[];
  /** Words to go to: the first of `quotes` that can be seen. `seq` changes with each request. */
  find: { quotes: string[]; seq: number } | null;
  /** What is selected and where in the window that is; null when nothing is, or it has moved. */
  onSelect: (selection: { text: string; place: WindowPlace } | null) => void;
  onOpenNote: (noteId: number) => void;
  /** The learner asks to see the words that can't be seen here, or the page that can't be shown, in the reader. */
  onShowInReader: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<"opening" | "ready" | "gone">("opening");
  const [link, setLink] = useState<string | null>(null);
  const [unseen, setUnseen] = useState(false);
  const [tip, setTip] = useState<{ text: string; place: WindowPlace } | null>(null);
  const [choices, setChoices] = useState<{ x: number; y: number; notes: { id: number; label: string }[] } | null>(null);
  const loads = useRef(0);
  /** The words being looked for: what is left to try when the frame can't see these. */
  const search = useRef<{ seq: number; left: string[] }>({ seq: 0, left: [] });

  const send = (message: ToFrame) => frame.current?.contentWindow?.postMessage(message, "*");
  const placeOf = (rect: FrameRect): WindowPlace | null => {
    const box = frame.current?.getBoundingClientRect();
    return box ? placeInWindow(rect, box, window.innerHeight) : null;
  };

  function lookForNext() {
    const [quote, ...left] = search.current.left;
    if (quote === undefined) return setUnseen(true);
    search.current = { seq: search.current.seq + 1, left };
    send({ om: 1, type: "find", seq: search.current.seq, quote });
  }

  function clickMark(id: number, place: WindowPlace) {
    const clicked = notes.find((n) => n.id === id);
    if (!clicked) return;
    // As in the reader: one note with the learner's own words is opened; of several on the same words, one is picked.
    const same = notes.filter((n) => bare(n.quote) === bare(clicked.quote));
    const own = same.filter((n) => n.words);
    if (own.length === 1 || same.length === 1) return onOpenNote((own[0] ?? clicked).id);
    setTip(null);
    setChoices({ x: place.x, y: place.bottom, notes: same.map((n) => ({ id: n.id, label: shortLabel(n) })) });
  }

  function hear(message: FromFrame) {
    if (message.type === "ready") return setStatus(status === "opening" ? "ready" : "gone");
    if (status !== "ready") return;
    switch (message.type) {
      case "selection": {
        const place = message.rect && placeOf(message.rect);
        return onSelect(message.text && place ? { text: message.text, place } : null);
      }
      case "scrolled":
        setTip(null);
        return onSelect(null);
      case "link":
        return setLink(message.href);
      case "mark": {
        const place = message.rect && placeOf(message.rect);
        if (message.id === null || !place) return setTip(null);
        if (message.click) return clickMark(message.id, place);
        const text = notes.find((n) => n.id === message.id)?.words.slice(0, 240);
        return setTip(text ? { text, place } : null);
      }
      case "found":
        if (message.seq !== search.current.seq) return;
        if (!message.seen) return lookForNext();
        return frame.current?.scrollIntoView({ block: "nearest" });
      case "key":
        if (message.key === "Escape") {
          setLink(null);
          setTip(null);
          onSelect(null);
        }
        return pressInApp(message.key);
    }
  }
  // The listeners stay; what they call is the latest.
  const latest = useRef({ hear, onSelect });
  latest.current = { hear, onSelect };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // A sandboxed frame's origin is always "null": the window it comes from is what tells it apart.
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const message = readMessage(e.data);
      if (message) latest.current.hear(message);
    };
    // The app's page scrolled, with the frame in it: what stands by a place in the frame goes.
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node) || !frame.current || !e.target.contains(frame.current)) return;
      setTip(null);
      latest.current.onSelect(null);
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  useEffect(() => {
    if (status !== "ready") return;
    send({ om: 1, type: "marks", marks: notes.map((n) => ({ id: n.id, quote: n.quote, note: n.words !== "" })) });
  }, [status, notes]);

  useEffect(() => {
    setUnseen(false);
    if (status !== "ready" || !find || find.quotes.length === 0) return;
    search.current.left = find.quotes;
    lookForNext();
  }, [status, find?.seq]);

  // Loaded, and silent: it isn't the saved page (an error, or a page it went to).
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!loaded || status !== "opening") return;
    const timer = setTimeout(() => setStatus("gone"), READY_WITHIN);
    return () => clearTimeout(timer);
  }, [loaded, status]);
  function onLoad() {
    loads.current += 1;
    setLoaded(true);
    if (loads.current > 1) setStatus("gone");
  }

  if (status === "gone") {
    return (
      <div className="panel original-gone" role="alert">
        <p>The saved page can't be shown here, so it was closed.</p>
        <button type="button" className="btn small" onClick={onShowInReader}>Show it in the reader</button>
      </div>
    );
  }
  return (
    <div className="original">
      {unseen && (
        <div className="original-bar" role="status">
          <span>These words can't be seen on the original page.</span>
          <button type="button" className="btn small" onClick={onShowInReader}>Show them in the reader</button>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setUnseen(false)}>×</button>
        </div>
      )}
      {status === "opening" && <p className="muted thinking">Opening the saved page…</p>}
      <iframe ref={frame} className="original-frame" src={src} sandbox="allow-scripts" referrerPolicy="no-referrer" title={`The saved page: ${title}`} onLoad={onLoad} />
      {link && (
        <div className="original-bar" role="status" aria-label="A link on the page">
          <span className="original-address">{link}</span>
          <a className="btn small" href={link} target="_blank" rel="noreferrer noopener" onClick={() => setLink(null)}>Open in your browser</a>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setLink(null)}>×</button>
        </div>
      )}
      {tip && (
        <div className="note-mark-tip" role="tooltip" style={{ left: Math.max(8, Math.min(tip.place.x, window.innerWidth - 300)), top: Math.min(tip.place.bottom + 8, window.innerHeight - 110) }}>{tip.text}</div>
      )}
      <NoteChoices at={choices} onOpen={onOpenNote} onClose={() => setChoices(null)} />
    </div>
  );
}
