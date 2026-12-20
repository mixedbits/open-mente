import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { LuArrowDown } from "react-icons/lu";

/** How far from the end, in pixels, still counts as at the latest message. */
const NEAR_END = 80;

/** How far a conversation is scrolled up from its end. */
export function fromEnd(el: { scrollHeight: number; scrollTop: number; clientHeight: number }): number {
  return el.scrollHeight - el.scrollTop - el.clientHeight;
}

/**
 * A tutor's conversation (`log`, the box that scrolls) opens on its latest message, and keeps to the latest while
 * the learner is there: a reply coming in, or one they send, is followed. Scrolled up to read, it stays put, and
 * `away` says so, for the arrow back (`ToLatest`).
 * - `content`: what changes when the conversation does (its messages, a reply coming in).
 * - `sent`: how many turns the learner has sent; one more brings the latest into view wherever they were.
 * - `open`: whether the conversation is shown; it opens on the latest again each time it is.
 */
export function useLatestMessage(log: RefObject<HTMLElement | null>, content: unknown, sent: number, open = true) {
  const [away, setAway] = useState(false);
  /** Whether the learner is at the latest message, as of their last scroll. */
  const atEnd = useRef(true);
  /** Whether the conversation was brought to its latest since it was shown. */
  const opened = useRef(false);
  const lastSent = useRef(sent);

  useEffect(() => {
    const el = log.current;
    if (!el || !open) return;
    const onScroll = () => {
      const far = fromEnd(el) > NEAR_END;
      atEnd.current = !far;
      setAway(far);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [log, open]);

  useEffect(() => {
    if (!open) opened.current = false;
  }, [open]);

  // Before it is painted, so a conversation opened doesn't show its start first.
  useLayoutEffect(() => {
    const el = log.current;
    if (!el || !open) return;
    const sentOne = sent !== lastSent.current;
    lastSent.current = sent;
    if (opened.current && !atEnd.current && !sentOne) return;
    el.scrollTop = el.scrollHeight;
    opened.current = true;
    atEnd.current = true;
    setAway(false);
  }, [log, content, sent, open]);

  const toLatest = () => {
    const el = log.current;
    if (!el) return;
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: instant ? "auto" : "smooth" });
  };
  return { away, toLatest };
}

/** The arrow back to the latest message, shown while the learner has scrolled up: kept at the foot of the conversation. */
export function ToLatest({ away, onClick }: { away: boolean; onClick: () => void }) {
  if (!away) return null;
  return (
    <button type="button" className="to-latest" aria-label="Go to the latest message" title="Go to the latest message" onClick={onClick}>
      <LuArrowDown aria-hidden="true" />
    </button>
  );
}
