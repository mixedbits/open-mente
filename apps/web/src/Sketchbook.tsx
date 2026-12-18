import { read, still } from "@openmente/sketch";
import { useEffect, useMemo, useState } from "react";
import * as api from "./api.ts";
import type { SketchbookEntry, SketchFrom } from "./api.ts";
import { SketchDialog, sketchName } from "./SketchFigure.tsx";

/**
 * The Sketchbook (SK8): the sketches the tutors drew for a goal or research space, newest first, each a small still with
 * its title, its date and where it was drawn. One opens large in the same dialog as a sketch's Expand. Each is drawn by
 * the sketchbook from its block, as in the text: nothing else of it becomes markup.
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
  name: string;
}

/** A sketch's still and name, drawn by the sketchbook: the title, or its words when it has none. */
export function drawnEntry(entry: SketchbookEntry): DrawnEntry {
  const scene = read(entry.block);
  const { svg, words } = still(scene);
  const name = scene.title?.trim() || words || sketchName(scene);
  return { ...entry, svg, name };
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Where a sketch was drawn, in words. */
export function whereDrawn(from: SketchFrom): string {
  if (from.kind === "space") return "This space's tutor";
  if (from.kind === "goal") return "The goal's tutor";
  if (from.title) return `Lesson: ${from.title}`;
  return "A lesson";
}

/** The list itself: the empty line, or each sketch to open, with its link where there is one. */
export function SketchbookList({ sketches, onOpen, linkTo }: { sketches: DrawnEntry[]; onOpen: (entry: DrawnEntry) => void; linkTo: (from: SketchFrom) => SketchLink | null }) {
  if (sketches.length === 0) return <p className="muted sketchbook-empty">{SKETCHBOOK_EMPTY}</p>;
  return (
    <ul className="sketchbook-list">
      {sketches.map((s, i) => {
        const link = linkTo(s.from);
        return (
          <li key={`${s.at}-${i}`}>
            <button type="button" className="sketchbook-open" aria-haspopup="dialog" onClick={() => onOpen(s)}>
              {/* The markup is built by the sketchbook from numbers and escaped labels only. */}
              <span className="sketchbook-thumb" aria-hidden="true" dangerouslySetInnerHTML={{ __html: s.svg }} />
              <span className="sketchbook-text">
                <span className="note-name">{s.name}</span>
                <span className="muted">{`${day(s.at)} · ${whereDrawn(s.from)}`}</span>
              </span>
            </button>
            {link && (
              <button type="button" className="link" onClick={link.go}>
                {link.label}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The Sketchbook tab: read when it is opened, so a sketch just drawn is in it. */
export function Sketchbook({ slug, linkTo }: { slug: string; linkTo: (from: SketchFrom) => SketchLink | null }) {
  const [sketches, setSketches] = useState<SketchbookEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<DrawnEntry | null>(null);
  useEffect(() => {
    let live = true;
    api
      .getSketchbook(slug)
      .then((s) => live && setSketches(s))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug]);
  const list = useMemo(() => (sketches ?? []).map(drawnEntry), [sketches]);
  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!sketches) return <p className="muted">Loading…</p>;
  return (
    <>
      <SketchbookList sketches={list} onOpen={setOpen} linkTo={linkTo} />
      {open && <SketchDialog block={open.block} onClose={() => setOpen(null)} />}
    </>
  );
}
