import { read, still } from "@openmente/sketch";
import { useEffect, useMemo, useState } from "react";
import * as api from "./api.ts";
import type { Sketchbook as Book, SketchbookEntry, SketchFrom } from "./api.ts";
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
      <button type="button" className="sketchbook-open" aria-haspopup="dialog" onClick={(e) => onOpen(entry, e.currentTarget)}>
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
        <button type="button" className="link" aria-label={`Remove “${entry.name}” from the sketchbook`} onClick={() => onRemove(entry)}>
          Remove from sketchbook
        </button>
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

/** The Sketchbook tab: read when it is opened, so a sketch just drawn is in it. */
export function Sketchbook({ slug, linkTo }: { slug: string; linkTo: ListProps["linkTo"] }) {
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ entry: DrawnEntry; opener: HTMLElement } | null>(null);
  useEffect(() => {
    let live = true;
    api
      .getSketchbook(slug)
      .then((b) => live && setBook(b))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug]);
  const list = useMemo(() => (book?.sketches ?? []).map(drawnEntry), [book]);
  const remove = (entry: DrawnEntry) => {
    setError(null);
    api
      .removeFromSketchbook(slug, entry.id)
      .then(() => setBook((b) => b && { ...b, sketches: b.sketches.filter((s) => s.id !== entry.id) }))
      .catch((e: Error) => setError(e.message));
  };
  if (!book) return error ? <p className="error-text" role="alert">{error}</p> : <p className="muted">Loading…</p>;
  return (
    <>
      {error && <p className="error-text" role="alert">{error}</p>}
      <SketchbookList sketches={list} older={book.older} onOpen={(entry, opener) => setOpen({ entry, opener })} onRemove={remove} linkTo={linkTo} />
      {open && <SketchDialog block={open.entry.block} opener={open.opener} onClose={() => setOpen(null)} />}
    </>
  );
}
