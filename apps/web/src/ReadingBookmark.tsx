import { useEffect, useState, type RefObject } from "react";
import { LuBookmark, LuX } from "react-icons/lu";
import { clearBookmark, type Bookmark } from "./api.ts";
import { locate, textIndex, toRange } from "./marks.ts";
import type { OriginalControls } from "./OriginalPage.tsx";

interface Props {
  source: { id: number };
  mark: Bookmark | null;
  onClear: () => void;
  article: RefObject<HTMLElement | null>;
  original: boolean;
  frame: OriginalControls | null;
  /** The page was opened to go somewhere else (a note's passage, a tutor's quote): that wins. */
  requested: boolean;
  /** Changes when the text does. */
  version: string;
  /** Changes when the reader's own marks do: they rewrite the text nodes a highlight stands on. */
  marked: unknown;
}

/** The bookmarked words as they stand in the reader's text, found as a note's passage is. */
function passageIn(article: HTMLElement, mark: Bookmark): Range | null {
  const index = textIndex(article);
  const span = locate(index, mark.words, { before: mark.before, after: mark.after });
  return span ? withEnds(toRange(index, span), mark.words) : null;
}

/** Words are found by their letters: the brackets or full stop selected with them are taken in again. */
function withEnds(range: Range, words: string): Range {
  const opening = /^[^\p{L}\p{N}\s]*/u.exec(words)![0];
  const closing = /[^\p{L}\p{N}\s]*$/u.exec(words)![0];
  const { startContainer: start, startOffset: from, endContainer: end, endOffset: to } = range;
  if (opening && (start as Text).data?.slice(0, from).endsWith(opening)) range.setStart(start, from - opening.length);
  if (closing && (end as Text).data?.startsWith(closing, to)) range.setEnd(end, to + closing.length);
  return range;
}

type Painted = { set(name: string, value: unknown): void; delete(name: string): void };
declare const Highlight: undefined | (new (...ranges: Range[]) => unknown);
const painted = (): Painted | null => (typeof CSS !== "undefined" && "highlights" in CSS ? (CSS as unknown as { highlights: Painted }).highlights : null);

/**
 * The bookmark of a saved link: its words stay highlighted, the page goes to them when opened, and a small button
 * goes back to them or removes it. It is made from a selection, as a note is.
 */
export function ReadingBookmark({ source, mark, onClear, article, original, frame, requested, version, marked }: Props) {
  const [problem, setProblem] = useState("");
  const ready = !original || !!frame;

  function go() {
    if (!mark || !article.current) return;
    setProblem("");
    if (original) return frame?.go(mark, (seen) => setProblem(seen ? "" : "The bookmarked text isn't on this page."));
    const range = passageIn(article.current, mark);
    if (!range) return setProblem("The bookmarked text isn't on this page.");
    window.scrollBy(0, range.getBoundingClientRect().top - 96);
  }

  // Only opening a view goes to it: saving one never moves the page.
  useEffect(() => {
    if (ready && !requested && mark?.words) go();
  }, [original, ready]);
  useEffect(() => setProblem(""), [mark]);
  // (The original paints its own, with the notes' marks.)
  useEffect(() => {
    const paint = painted();
    if (original || !mark || !article.current || !paint || !Highlight) return;
    const range = passageIn(article.current, mark);
    if (range) paint.set("bookmark", new Highlight(range));
    return () => paint.delete("bookmark");
  }, [mark, original, version, marked]);

  if (!mark?.words) return null;
  async function remove() {
    try {
      await clearBookmark(source.id);
      onClear();
    } catch (error) {
      setProblem((error as Error).message);
    }
  }
  return (
    <div className="reading-bookmark" role="group" aria-label="Bookmark">
      {problem && <span role="status">{problem}</span>}
      <button type="button" className="icon-btn" aria-label="Go to bookmark" title="Go to bookmark" disabled={!ready} onClick={go}><LuBookmark aria-hidden="true" /></button>
      <button type="button" className="icon-btn" aria-label="Remove bookmark" title="Remove bookmark" onClick={() => void remove()}><LuX aria-hidden="true" /></button>
    </div>
  );
}
