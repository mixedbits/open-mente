import { read, still } from "@openmente/sketch";
import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api.ts";
import type { Sketchbook as Book, SketchbookEntry, SketchFrom } from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { SketchDialog } from "./SketchFigure.tsx";

/**
 * The Sketchbook (SK8, SK10): the sketches the tutors drew for a goal or research space, newest first, each a card with
 * a small still, its title, its date and where it was drawn. One opens large in the same dialog as a sketch's Expand,
 * and can be taken out. Each is drawn by the sketchbook from its block, as in the text: nothing else of it becomes markup.
 */

/** What the panel says when there is nothing in it yet. */
export const SKETCHBOOK_EMPTY = "The pictures the tutor draws for you are kept here. Ask it to draw or sketch something.";

/** A link to where a sketch was drawn, when the page can go there. */
export interface SketchLink {
  label: string;
  go: () => void;
}

/** A sketch with its still drawn, for the list. */
export interface DrawnEntry extends SketchbookEntry {
  svg: string;
}

/** A sketch's still, drawn by the sketchbook. */
export function drawnEntry(entry: SketchbookEntry): DrawnEntry {
  return { ...entry, svg: still(read(entry.block)).svg };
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
}

/** One sketch's card: open it, go where it was drawn, take it out. */
function SketchCard({ entry, onOpen, onRemove, linkTo }: Omit<ListProps, "sketches" | "older"> & { entry: DrawnEntry }) {
  const link = entry.linked ? linkTo(entry) : null;
  return (
    <li className="sketchbook-card">
      <button type="button" className="sketchbook-open" data-sketch={entry.id} aria-haspopup="dialog" onClick={(e) => onOpen(entry, e.currentTarget)}>
        {/* The markup is built by the sketchbook from numbers and escaped labels only. */}
        <span className="sketchbook-thumb" aria-hidden="true" dangerouslySetInnerHTML={{ __html: entry.svg }} />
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
  const list = useMemo(() => (book?.sketches ?? []).map(drawnEntry), [book]);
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
      <SketchbookList sketches={list} older={book.older} onOpen={(entry, opener) => setOpen({ entry, opener })} onRemove={(entry) => void remove(entry)} linkTo={linkTo} />
      {open && <SketchDialog block={open.entry.block} opener={open.opener} onClose={() => setOpen(null)} />}
    </div>
  );
}
