import { useEffect, useState } from "react";
import type { Anchor } from "../marks.ts";
import { selectionText } from "../selection.ts";

/** A selection that is one formula, which can be graphed. */
export const oneFormula = (text: string) => /^\${1,2}[^$]+\${1,2}$/.test(text.trim()) && /[a-z]/i.test(text);

/** Text selected in the session, and where its buttons go. */
export interface Picked { text: string; x: number; y: number; mid: number; top: number; bottom: number; lesson: boolean }
/** A passage being noted (NB5). */
export interface Noting { text: string; x: number; top: number; bottom: number; anchor: Anchor | null }
/** A passage of the lesson being reported as wrong. */
export interface Reporting { text: string; x: number; top: number; bottom: number }

const inside = (n: Node | null | undefined) => {
  const el = n ? (n.nodeType === 1 ? (n as Element) : n.parentElement) : null;
  // A lesson under way, or a finished one read again (LS3).
  return !!el?.closest(".page.session, .past-lesson") && !el.closest("textarea, input, math-field, dialog, .ask-selection, .highlight-note, .lesson-reading") && (!el.closest(".tutor") || !!reply(el));
};
// The tutor's reply a place is in (what the tutor said; not the learner's own messages, nor the rest of the panel).
const reply = (n: Node | null) => (n?.nodeType === 1 ? (n as Element) : n?.parentElement)?.closest(".tutor-log .bubble.assistant") ?? null;
// In the lesson's own text: the part a problem can be reported in.
const inLesson = (n: Node | null) => !!(n?.nodeType === 1 ? (n as Element) : n?.parentElement)?.closest(".lesson");

/** What is highlighted in the session: the passage quoted to the tutor, the selection its buttons are offered for, and a passage being noted or reported. */
export function useHighlight() {
  // Ask about a highlight: text selected in the session (not in a text box) offers buttons by the
  // selection; the passage then travels with the question, or becomes a note. In the tutor panel
  // only the conversation itself counts: what the tutor said can be noted as the lesson's text can.
  const [quote, setQuoteText] = useState<string | null>(null);
  const [quoteIsProblem, setQuoteIsProblem] = useState(false);
  /** A highlighted passage (or none): not a problem. */
  const setQuote = (q: string | null) => {
    setQuoteIsProblem(false);
    setQuoteText(q);
  };
  const [pick, setPick] = useState<Picked | null>(null);
  /** A passage being noted (NB5): its editor stays open while the page scrolls or the selection goes. */
  const [noting, setNoting] = useState<Noting | null>(null);
  /** A passage of the lesson being reported as wrong. */
  const [reporting, setReporting] = useState<Reporting | null>(null);
  useEffect(() => {
    const onSelect = () => {
      const sel = window.getSelection();
      const editing = /^(TEXTAREA|INPUT|MATH-FIELD)$/.test(document.activeElement?.tagName ?? "");
      // Both ends in the session's own text: not dragged into the tutor, and not text being typed.
      if (!sel || sel.isCollapsed || sel.rangeCount === 0 || editing || !inside(sel.anchorNode) || !inside(sel.focusNode)) return setPick(null);
      // Within one reply of the tutor's, or wholly outside the conversation: not from the lesson into a reply, nor across two.
      if (reply(sel.anchorNode) !== reply(sel.focusNode)) return setPick(null);
      const text = selectionText(sel.getRangeAt(0));
      const r = sel.getRangeAt(0).getBoundingClientRect();
      if (text.length < 3 || (r.width === 0 && r.height === 0) || r.bottom < 0 || r.top > window.innerHeight) return setPick(null);
      // The buttons, centered on the selection and kept on the screen: three of them in the lesson's text.
      const wide = (inLesson(sel.anchorNode) && inLesson(sel.focusNode) ? 410 : 260) + (oneFormula(text) ? 90 : 0);
      setPick({ text: text.slice(0, 2000), x: Math.max(8, Math.min(r.left + r.width / 2 - wide / 2, window.innerWidth - wide - 30)), y: Math.max(8, r.top - 40), mid: r.left + r.width / 2, top: r.top, bottom: r.bottom, lesson: inLesson(sel.anchorNode) && inLesson(sel.focusNode) });
    };
    // Scrolling moves the selection: hide the button (it comes back with the next selection change) rather than chase it.
    const onScroll = () => setPick((p) => (p ? null : p));
    document.addEventListener("selectionchange", onSelect);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("selectionchange", onSelect);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  return { quote, setQuoteText, quoteIsProblem, setQuoteIsProblem, setQuote, pick, setPick, noting, setNoting, reporting, setReporting };
}
