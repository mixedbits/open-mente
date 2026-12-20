import { read, still } from "@openmente/sketch";
import type { renderFigure } from "figurefactory";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { inTurn } from "./figureTurns.ts";
import { useOnScreen, watches } from "./useOnScreen.ts";
import * as api from "./api.ts";
import type { Sketchbook as Book, SketchbookEntry, SketchFrom } from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { figureStill, loadFigureEngine, svgDataUrl } from "./figureBlock.ts";
import { SketchDialog } from "./SketchFigure.tsx";
import { useColorScheme } from "./useColorScheme.ts";

/** A figure's dialog (FE4), with the engine and its player: loaded when a figure is first opened. */
const FigureDialog = lazy(() => import("./FigureView.tsx").then((m) => ({ default: m.FigureDialog })));

/**
 * The Sketchbook (SK8, SK10): the sketches the tutors drew for a goal or research space, newest first, each a card with
 * a small still, its title, its date and where it was drawn. One opens large in the same dialog as a sketch's Expand,
 * and can be taken out. Each is drawn by the sketchbook from its block, as in the text: nothing else of it becomes markup.
 * A figure (FE4) is drawn by FigureFactory, its card's still as an image.
 */

/** What the panel says when there is nothing in it yet. */
export const SKETCHBOOK_EMPTY = "The pictures the tutor draws for you are kept here. Ask it to draw or sketch something.";

/** A link to where a sketch was drawn, when the page can go there. */
export interface SketchLink {
  label: string;
  go: () => void;
}

/** A sketch with its still drawn, for the list: a sketch's SVG; a figure's card is drawn when it comes into view (FE4). */
export interface DrawnEntry extends SketchbookEntry {
  svg: string;
}

/**
 * The width a figure's card still is laid out to: wide, as in the text, so it keeps its shape at a card's size (laid
 * out narrow, an illustration puts its labels in a key below and becomes a tall sliver).
 */
const THUMB_WIDTH = 860;

/** The largest still a card shows, in characters of its image's address: past it, the card shows the figure's name. */
const THUMB_CHARS = 300_000;

/** The most cards' stills kept drawn, by entry and theme; the oldest are let go first. */
const THUMBS_KEPT = 400;

/** A figure card's still: an image, or too large for a card. */
export type FigureThumb = { image: string } | { large: true };

const thumbs = new Map<string, FigureThumb | null>();
const sketchStills = new Map<number, string>();

/** Keeps a value by its key, letting the oldest go past the most kept. */
function keep<K, V>(kept: Map<K, V>, key: K, value: V): V {
  kept.set(key, value);
  if (kept.size > THUMBS_KEPT) kept.delete(kept.keys().next().value!);
  return value;
}

/**
 * A figure card's still, drawn once for each entry and theme and kept: a change to the list, or the theme changing
 * back, draws nothing again. Null for one the engine refuses.
 */
export function figureThumb(render: typeof renderFigure, entry: SketchbookEntry, theme: "light" | "dark"): FigureThumb | null {
  const key = `${entry.id}|${theme}|${entry.block.length}`;
  if (thumbs.has(key)) return thumbs.get(key)!;
  const drawn = figureStill(render, entry.block, { theme, maxWidth: THUMB_WIDTH });
  if (!drawn.ok) return keep(thumbs, key, null);
  const image = svgDataUrl(drawn.svg);
  return keep(thumbs, key, image.length > THUMB_CHARS ? { large: true } : { image });
}

/** A sketch's still, drawn by the sketchbook once for each entry; a figure's card is drawn by `FigureCard`. */
export function drawnEntry(entry: SketchbookEntry): DrawnEntry {
  if (entry.format === "figure") return { ...entry, svg: "" };
  const kept = sketchStills.get(entry.id);
  return { ...entry, svg: kept ?? keep(sketchStills, entry.id, still(read(entry.block)).svg) };
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Where a sketch was drawn, in words. */
export function whereDrawn(from: SketchFrom): string {
  if (from.kind === "space") return "This space's tutor";
  if (from.kind === "goal") return "The goal's tutor";
  if (from.title) return `Lesson: ${from.title}`;
  return "A lesson";
}

/** The line under the list when older sketches aren't in it, or null. */
export function olderLine(older: number): string | null {
  if (older <= 0) return null;
  const sketches = older === 1 ? "sketch isn't" : "sketches aren't";
  return `${older.toLocaleString()} older ${sketches} shown.`;
}

interface ListProps {
  sketches: DrawnEntry[];
  older: number;
  /** A sketch picked: opened large, with focus given back to `opener` when it closes. */
  onOpen: (entry: DrawnEntry, opener: HTMLElement) => void;
  onRemove: (entry: DrawnEntry) => void;
  /** Where a sketch can be gone to, when where it was drawn is still there. */
  linkTo: (entry: DrawnEntry) => SketchLink | null;
  /** FigureFactory's renderer, for figures' cards (FE4); none until it is loaded. */
  render?: typeof renderFigure | null;
}

/** A card's small still: a sketch's SVG, or a figure's still as an image (FE4). */
function Thumb({ entry, render }: { entry: DrawnEntry; render: typeof renderFigure | null }) {
  if (entry.format === "figure") return <FigureCard entry={entry} render={render} />;
  // The markup is built by the sketchbook from numbers and escaped labels only.
  return <span className="sketchbook-thumb" aria-hidden="true" dangerouslySetInnerHTML={{ __html: entry.svg }} />;
}

/** On a figure's card when the engine can't draw it. */
export const FIGURE_CARD_FAILED = "Couldn't be drawn";

/**
 * A figure card's still (FE4): drawn when the card comes into view, in its turn, light or dark as the page; one too
 * large for a card shows the figure's name. Outside a browser (tests) it is drawn at once.
 */
function FigureCard({ entry, render }: { entry: DrawnEntry; render: typeof renderFigure | null }) {
  const theme = useColorScheme();
  const place = useRef<HTMLSpanElement>(null);
  const onScreen = useOnScreen(place);
  // Undefined: not drawn yet (or the engine isn't loaded); null: the engine refused it.
  const now = () => (render ? figureThumb(render, entry, theme) : undefined);
  const [thumb, setThumb] = useState<FigureThumb | null | undefined>(() => (watches() ? undefined : now()));
  useEffect(() => {
    if (!watches() || !render || !onScreen) return;
    let live = true;
    inTurn(() => {
      if (live) setThumb(now());
    });
    return () => {
      live = false;
    };
  }, [render, onScreen, theme, entry.id]);
  if (thumb === null) return <span ref={place} className="sketchbook-thumb figure-thumb figure-thumb-large" aria-hidden="true">{FIGURE_CARD_FAILED}</span>;
  if (thumb && "large" in thumb) return <span ref={place} className="sketchbook-thumb figure-thumb figure-thumb-large" aria-hidden="true">{entry.name}</span>;
  return <span ref={place} className="sketchbook-thumb figure-thumb" aria-hidden="true">{thumb && <img src={thumb.image} alt="" />}</span>;
}

/** One sketch's card: open it, go where it was drawn, take it out. */
function SketchCard({ entry, onOpen, onRemove, linkTo, render = null }: Omit<ListProps, "sketches" | "older"> & { entry: DrawnEntry }) {
  const link = entry.linked ? linkTo(entry) : null;
  return (
    <li className="sketchbook-card">
      <button type="button" className="sketchbook-open" data-sketch={entry.id} aria-haspopup="dialog" onClick={(e) => onOpen(entry, e.currentTarget)}>
        <Thumb entry={entry} render={render} />
        <span className="sketchbook-text">
          <span className="note-name">{entry.name}</span>
          <span className="muted">{`${day(entry.at)} · ${whereDrawn(entry.from)}`}</span>
        </span>
      </button>
      <span className="sketchbook-actions">
        {link && (
          <button type="button" className="link" onClick={link.go}>
            {link.label}
          </button>
        )}
        {/* It can't be put back: asked first, as the app's other removals are. */}
        <ConfirmButton key={entry.id} className="link" label={`Remove “${entry.name}” from the sketchbook`} ask="Remove this sketch? It can't be put back." yes="Remove it" onConfirm={() => onRemove(entry)}>
          Remove from sketchbook
        </ConfirmButton>
      </span>
    </li>
  );
}

/** The list itself: the empty line, or each sketch's card, and a line when older ones aren't shown. */
export function SketchbookList({ sketches, older, ...card }: ListProps) {
  if (sketches.length === 0) return <p className="muted sketchbook-empty">{SKETCHBOOK_EMPTY}</p>;
  const more = olderLine(older);
  return (
    <>
      <ul className="sketchbook-list">
        {sketches.map((s) => (
          <SketchCard key={s.id} entry={s} {...card} />
        ))}
      </ul>
      {more && <p className="muted sketchbook-older">{more}</p>}
    </>
  );
}

/**
 * Where focus goes once a sketch is removed (SK11): the next card's, else the one before's (by id), else nowhere in
 * the list (null: the panel's heading).
 */
export function focusAfterRemove(ids: number[], removed: number): number | null {
  const at = ids.indexOf(removed);
  if (at < 0) return null;
  return ids[at + 1] ?? ids[at - 1] ?? null;
}

/**
 * Removes a sketch, then reads the book again (SK11): its list and its count of older ones are right (an older one may
 * now be listed). With where focus goes next.
 */
export async function removeAndReread(ids: number[], removed: number, calls: { remove: (id: number) => Promise<unknown>; read: () => Promise<Book> }): Promise<{ book: Book; focus: number | null }> {
  await calls.remove(removed);
  const book = await calls.read();
  return { book, focus: focusAfterRemove(ids, removed) };
}

/** Focus on a card's open button, or on the panel's heading when there is none. */
function focusInPanel(list: HTMLElement | null, id: number | null) {
  const card = id === null ? null : list?.querySelector<HTMLElement>(`[data-sketch="${id}"]`);
  if (card) return card.focus();
  const heading = list?.closest("aside")?.querySelector<HTMLElement>("h2");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus();
}

/** The Sketchbook tab: read when it is opened, so a sketch just drawn is in it. With `sessionId`, one lesson's sketches (SK13). */
export function Sketchbook({ slug, sessionId, linkTo }: { slug: string; sessionId?: string; linkTo: ListProps["linkTo"] }) {
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ entry: DrawnEntry; opener: HTMLElement } | null>(null);
  /** Said once a sketch is removed, for a screen reader. */
  const [status, setStatus] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  /** The card to focus once the book is read again after a removal (null: the heading); undefined: none pending. */
  const focusNext = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api
      .getSketchbook(slug, sessionId)
      .then((b) => live && setBook(b))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug, sessionId]);
  useEffect(() => {
    if (focusNext.current === undefined) return;
    focusInPanel(panel.current, focusNext.current);
    focusNext.current = undefined;
  }, [book]);
  const render = useFigureEngine(book?.sketches.some((s) => s.format === "figure") ?? false);
  const list = useMemo(() => (book?.sketches ?? []).map((s) => drawnEntry(s)), [book]);
  const remove = async (entry: DrawnEntry) => {
    setError(null);
    setStatus("");
    try {
      const calls = { remove: (id: number) => api.removeFromSketchbook(slug, id), read: () => api.getSketchbook(slug, sessionId) };
      const { book: again, focus } = await removeAndReread(list.map((s) => s.id), entry.id, calls);
      focusNext.current = focus;
      setStatus("Removed");
      setBook(again);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!book) return error ? <p className="error-text" role="alert">{error}</p> : <p className="muted">Loading…</p>;
  return (
    <div ref={panel}>
      <p className="visually-hidden" role="status">{status}</p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <SketchbookList sketches={list} older={book.older} onOpen={(entry, opener) => setOpen({ entry, opener })} onRemove={(entry) => void remove(entry)} linkTo={linkTo} render={render} />
      {open && <EntryDialog entry={open.entry} opener={open.opener} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** An entry large: a sketch in its dialog, a figure in its own (FE4). */
function EntryDialog({ entry, opener, onClose }: { entry: DrawnEntry; opener: HTMLElement; onClose: () => void }) {
  if (entry.format !== "figure") return <SketchDialog block={entry.block} opener={opener} onClose={onClose} />;
  return (
    <Suspense fallback={null}>
      <FigureDialog block={entry.block} name={entry.name} opener={opener} onClose={onClose} />
    </Suspense>
  );
}

/** FigureFactory's renderer, loaded once a list has a figure in it (FE4); null until then. */
function useFigureEngine(needed: boolean): typeof renderFigure | null {
  const [render, setRender] = useState<typeof renderFigure | null>(null);
  useEffect(() => {
    if (!needed || render) return;
    let live = true;
    loadFigureEngine()
      .then((engine) => live && setRender(() => engine.renderFigure))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [needed, render]);
  return render;
}
