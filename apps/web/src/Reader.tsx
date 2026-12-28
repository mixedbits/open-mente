import { HighlightNote } from "./HighlightNote.tsx";
import { ConfirmButton } from "./Confirm.tsx";
import { useEffect, useMemo, useRef, useState, Fragment, type ReactNode } from "react";
import katex from "katex";
import * as api from "./api.ts";
import { NotebookPane } from "./Notebooks.tsx";
import { selectionText } from "./selection.ts";
import { BlockText, styledRun } from "./BlockText.tsx";
import { FigureBlock } from "./FigureBlock.tsx";
import { CopyTextEditor } from "./CopyTextEditor.tsx";
import { firstPageOf, PdfPages } from "./PdfPages.tsx";
import { anchorOf, fingerprint, useNoteMarks, type Anchor } from "./marks.ts";
import { NoteChoices } from "./NoteChoices.tsx";
import { ReadingBookmark } from "./ReadingBookmark.tsx";
import { LuBookmark } from "react-icons/lu";
import { OriginalPage, type OriginalControls, type PageNote } from "./OriginalPage.tsx";
import { keepFullWidth, keepOpeningAs, lettersOfCopy, opensAsOriginal, opensFullWidth, quoteForFrame, sectionQuotes, wordsInCopy, type WindowPlace } from "./originalPage.ts";
import { blockHolds, blockOfHighlight, ReaderTable, spanInTable } from "./ReaderTable.tsx";
import { ReplayOfferView } from "./CleanUp.tsx";
import { ChangeMark, highlightsNow, marksByBlock, TakenOutHighlights } from "./CopyChanges.tsx";
import { TUTOR_WORDS, VersionsMenu, VersionView } from "./Versions.tsx";
import type { CopyState, CopyVersion, Note, NoteSummary, ReplayOffer, Snapshot, SnapshotBlock } from "./api.ts";
import { appLink } from "./links.ts";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** What the copy is, for the versions menu: when it was saved, how long, and that highlights use it. */
function copyAbout(snapshot: Snapshot): string {
  const saved = snapshot.via === "link" ? "A copy saved" : snapshot.tutor ? "A document written by the tutor" : "Text you pasted";
  const looks = !snapshot.original && snapshot.via === "link" ? " Save a new copy to see the page as it looks." : "";
  return `${saved} on ${day(snapshot.retrievedAt)} · ${snapshot.words.toLocaleString()} words. Highlights and quotes use this copy, even if the page changes.${looks}`;
}
/** A date the page gave for itself, if it reads as one. */
const published = (p: string | null) => {
  if (!p) return null;
  const d = new Date(p);
  return Number.isNaN(d.getTime()) ? p : day(d.toISOString());
};
const squash = (t: string) => t.replace(/\s+/g, " ").trim();

/**
 * Where each saved passage is marked: in the block it was highlighted in, as far as the words around
 * it tell (a table's "Yes" or "1990" is often elsewhere too), else in the first block that contains
 * it, once. A passage that runs across blocks isn't marked; it is still in the notebook. A table's
 * spans are places in its caption and cells, one after the other (`ReaderTable`).
 */
function placeMarks(blocks: Snapshot["blocks"], highlights: NoteSummary[]): Map<number, [number, number][]> {
  const at = new Map<number, [number, number][]>();
  for (const h of highlights) {
    const q = squash(h.quote ?? "");
    if (q.length < 3) continue;
    const anchor = h.origin?.anchor ?? null;
    const likely = blockOfHighlight(blocks, q, anchor);
    const order = blocks.map((_, i) => i);
    for (const i of likely === null ? order : [likely, ...order]) {
      const block = blocks[i]!;
      if (block.type === "table") {
        const span = spanInTable(block, q, anchor);
        if (!span) continue;
        at.set(i, [...(at.get(i) ?? []), span]);
        break;
      }
      // Beside formulas a plain dollar sign is stored as "\$" and shown (so selected) as "$".
      const stored = block.math ? q.replace(/(^|[^\\$])\$(?=\d)/g, "$1\\$") : q;
      const found = [q, stored].map((t) => ({ t, from: block.text.indexOf(t) })).find((x) => x.from >= 0);
      if (!found) continue;
      at.set(i, [...(at.get(i) ?? []), [found.from, found.from + found.t.length]]);
      break;
    }
  }
  return at;
}

/** Formulas in a block's text: `$$…$$` on their own line, `$…$` inline. "\$" is a dollar sign. */
// An escaped dollar is matched first and left alone, so no lookbehind is needed (older webviews lack it).
const FORMULA = /(\\\$)|(\$\$[^$]+\$\$|\$(?:\\.|[^$\\\n])+\$)/g;

/** The most a formula from a page may move or stretch a part of itself. */
const MAX_FORMULA_EM = 12;

function Formula({ tex, display }: { tex: string; display: boolean }) {
  let html = "";
  try {
    html = katex.renderToString(tex, { throwOnError: false, displayMode: display, maxSize: MAX_FORMULA_EM });
  } catch {
    html = "";
  }
  // What can't be typeset is shown as it was written.
  return html ? <span className={display ? "reader-formula" : undefined} dangerouslySetInnerHTML={{ __html: html }} /> : <code>{tex}</code>;
}

/**
 * A block's text with its marked spans (overlapping ones run together) and, in a block that has
 * formulas, each formula typeset. Spans are positions in the stored text, so a mark can cover text,
 * a formula, or both.
 */
function rendered(block: Snapshot["blocks"][number], spans: [number, number][] | undefined, typeset = true): ReactNode {
  const text = block.text;
  const merged: [number, number][] = [];
  for (const [from, to] of [...(spans ?? [])].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  const math = typeset && !!block.math;
  // The text in pieces: plain runs and formulas, each with where it starts.
  const pieces: { at: number; text: string; formula: boolean }[] = [];
  if (math) {
    let pos = 0;
    for (const m of text.matchAll(FORMULA)) {
      if (m[1]) continue;
      if (m.index > pos) pieces.push({ at: pos, text: text.slice(pos, m.index), formula: false });
      pieces.push({ at: m.index, text: m[0], formula: true });
      pos = m.index + m[0].length;
    }
    if (pos < text.length) pieces.push({ at: pos, text: text.slice(pos), formula: false });
  } else pieces.push({ at: 0, text, formula: false });

  const plain = (t: string) => (math ? t.replaceAll("\\$", "$") : t);
  const look = (from: number, to: number) => styledRun(text, block.styles, from, to, plain);
  const out: ReactNode[] = [];
  for (const p of pieces) {
    const end = p.at + p.text.length;
    if (p.formula) {
      const display = p.text.startsWith("$$");
      const node = <Formula key={p.at} tex={p.text.slice(display ? 2 : 1, display ? -2 : -1)} display={display} />;
      out.push(merged.some(([from, to]) => from < end && to > p.at) ? <mark key={`f${p.at}`}>{node}</mark> : node);
      continue;
    }
    let pos = p.at;
    for (const [from, to] of merged) {
      if (to <= pos || from >= end) continue;
      const a = Math.max(from, pos);
      const b = Math.min(to, end);
      if (a > pos) out.push(<Fragment key={pos}>{look(pos, a)}</Fragment>);
      out.push(<mark key={`m${a}`}>{look(a, b)}</mark>);
      pos = b;
    }
    if (pos < end) out.push(<Fragment key={pos}>{look(pos, end)}</Fragment>);
  }
  return out;
}

/** Where a selection's node is among the reader's blocks: its body has one element for each block of the copy. */
function blockAt(body: HTMLElement, node: Node, offset: number, end: boolean): number {
  if (node === body) return end ? offset - 1 : offset;
  let inside: Node | null = node;
  while (inside && inside.parentNode !== body) inside = inside.parentNode;
  return inside ? Array.prototype.indexOf.call(body.children, inside) : -1;
}

/** The first and last block of the copy a selection is in (RT2). A selection that ends at the very start of a block doesn't take it in. */
function blocksOfSelection(body: HTMLElement, range: Range): { from: number; to: number } | null {
  const from = blockAt(body, range.startContainer, range.startOffset, false);
  let to = blockAt(body, range.endContainer, range.endOffset, true);
  if (to > from) {
    const start = document.createRange();
    start.setStart(body.children[to]!, 0);
    start.setEnd(range.endContainer, range.endOffset);
    if (!start.toString().trim()) to -= 1;
  }
  return from >= 0 && to >= from ? { from, to } : null;
}

/** Whether a selection takes in a block whose words are the tutor's, not the author's (RT8). */
export function holdsTutorWords(blocks: SnapshotBlock[], range: { from: number; to: number } | null | undefined): boolean {
  if (!range) return false;
  return blocks.slice(range.from, range.to + 1).some((block) => block.tutor);
}

/** A highlight's source, as its note names it: said to be the tutor's words when they are, so it isn't taken for the author's. */
export function highlightLabel(title: string, tutor: boolean): string {
  if (!tutor) return title.slice(0, 200);
  return `${title.slice(0, 170)} (the tutor's words)`;
}

/** Reader (the clean copy) or Original (the page as it looks, OV3). */
/**
 * A figure of the copy: its picture is the one saved with it, from the gateway, never the page's own address (D151),
 * so showing a copy contacts nobody.
 */
export function ReaderFigure({ block, sourceId, version, className, mark }: { block: SnapshotBlock; sourceId: number; version: string; className?: string | undefined; mark?: ReactNode }) {
  return (
    <figure className={className}>
      {mark}
      {block.image !== undefined && <img src={api.snapshotImageUrl(sourceId, block.image, version)} alt={block.text || "Figure"} loading="lazy" />}
      {block.text && <figcaption className="muted">{block.text}</figcaption>}
    </figure>
  );
}

/** Edits of pasted text not saved yet, by source (MD1): another document can be read and the edit gone on with. */
const drafts = new Map<number, api.TextDraft>();

function ViewSwitch({ original, onPick, labels = ["Original", "Reader"] }: { original: boolean; onPick: (original: boolean) => void; labels?: [string, string] }) {
  return (
    <div className="segmented" role="tablist" aria-label="How to show the page">
      <button type="button" role="tab" aria-selected={original} className={original ? "active" : ""} onClick={() => onPick(true)}>{labels[0]}</button>
      <button type="button" role="tab" aria-selected={!original} className={original ? "" : "active"} onClick={() => onPick(false)}>{labels[1]}</button>
    </div>
  );
}

/** The block of the copy at the top of the view: the first whose end is below the top quarter of the window. */
function blockInView(article: HTMLElement | null): number | null {
  if (!article) return null;
  const line = window.innerHeight / 4;
  const blocks = Array.from(article.children);
  const at = blocks.findIndex((b) => b.getBoundingClientRect().bottom > line);
  return at >= 0 ? at : null;
}

/** A copy's changes as the reader keeps them: none yet. */
const NO_CHANGES: CopyState = { versions: [], version: null, marks: [], found: [] };
/** The copy's state alone, from a reply that carries more (the copy, offers). */
const stateOf = ({ versions, version, marks, found }: CopyState): CopyState => ({ versions, version, marks, found });

/**
 * The reader (RD1): a resource's saved copy, to read and highlight in. A highlight becomes a quote
 * card in the goal's notebook, linked to this resource; the gateway keeps it only if the passage is
 * really in the copy.
 */
export function Reader({
  sourceId,
  find: findAsked = null,
  heading = null,
  goto = null,
  embedded = false,
  editable = false,
  marksVersion = 0,
  copyChanged = 0,
  onCopyChanged,
  versionsAsked = 0,
  onNoted,
  onAsk,
  askCost = null,
  onPlace,
  onPage,
  onOpenNote,
  onBack,
  onNotebooks,
}: {
  sourceId: number;
  /** A passage to scroll to and point out (a note's). */
  find?: string | null;
  /** Where to look, as a resource says it ("Chapter 3"): the copy opens at the heading that names it, if one does (RL1b). */
  heading?: string | null;
  /** Where to bring the text to (`seq` changes with each request): a block of the copy to put at the top, or `find` again. */
  goto?: { block: number | null; seq: number } | null;
  /** Inside a research space: the page around it has the way back and the notebook, so the reader shows neither. */
  embedded?: boolean;
  /** In a research space: text that was pasted, or added as a file, can be edited here (MD1). */
  editable?: boolean;
  /** Changes when the notebook changed outside the reader: the marks are read again. */
  marksVersion?: number;
  /** Changes when the copy was changed outside the reader (a change asked for in the conversation, RT3): it is read again. */
  copyChanged?: number;
  /** The copy was changed here (made, or undone). */
  onCopyChanged?: () => void;
  /** Counts asks to open the copy's versions from outside the reader (a change in the tutor's conversation, RT6). */
  versionsAsked?: number;
  /** A highlight was added. */
  onNoted?: () => void;
  /** In a space: take the selected passage to the tutor, to ask about it or to have it explained simply. */
  onAsk?: (text: string, explain: boolean) => void;
  /** What a question to the tutor costs, to show on "Explain simply", which asks at once. */
  askCost?: string | null;
  /** Where the learner is (RT1): the block of the copy at the top of the view, as it changes. */
  /** Where the learner is in the copy, as they scroll the reader; null on the original, where it isn't known. */
  onPlace?: (block: number | null) => void;
  /** A course PDF shown as its pages (GU1a): the page at the top of the view, as it changes; null in its text. */
  onPage?: (page: number | null) => void;
  /** Open a note where the page around the reader keeps the notebook. */
  onOpenNote?: (noteId: number) => void;
  onBack: () => void;
  onNotebooks: () => void;
}) {
  const [data, setData] = useState<{ source: { id: number; title: string; url: string | null; goalSlug: string }; snapshot: Snapshot } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notebookId, setNotebookId] = useState<number | null>(null);
  const [highlights, setHighlights] = useState<NoteSummary[]>([]);
  /** A selection, with the blocks of the copy it is in (none on the original). */
  const [pick, setPick] = useState<{ text: string; x: number; y: number; top: number; bottom: number; blocks?: { from: number; to: number } | null } | null>(null);
  /** The copy's versions and changed blocks (RT2, RT6). */
  const [copyState, setCopyState] = useState<CopyState>(NO_CHANGES);
  /** The versions menu is open (RT6), and a version being viewed in place of the copy. */
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [viewing, setViewing] = useState<{ version: CopyVersion; blocks: SnapshotBlock[] } | null>(null);
  /** The highlights as the changed copy has them: found again at their words now, or kept apart when their passage was taken out (RT3). */
  const now = useMemo(() => highlightsNow(highlights, copyState.found), [highlights, copyState.found]);
  /** A passage to point out: a highlight's is looked for at its words now, when a change made it be found again. */
  const find = (() => {
    const note = findAsked === null ? undefined : highlights.find((n) => n.quote === findAsked);
    const again = note ? copyState.found.find((f) => f.noteId === note.id) : undefined;
    return again?.quote ?? findAsked;
  })();
  const [undoing, setUndoing] = useState(false);
  /** The text the learner pasted, being edited in place of the copy (MD1), and which copy it was read from. */
  const [editing, setEditing] = useState<api.TextDraft | null>(() => (editable ? drafts.get(sourceId) : null) ?? null);
  /** The old copy's changes offered to this one (RT4), and Make it on them under way. */
  const [replay, setReplay] = useState<ReplayOffer | null>(null);
  const [replaying, setReplaying] = useState(false);
  /** A passage being noted: its editor stays open while the page scrolls or the selection goes. */
  const [noting, setNoting] = useState<{ text: string; x: number; top: number; bottom: number; anchor: Anchor | null; tutor: boolean } | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string; undo?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // The goal's notebook beside the article: write while you read; a highlight shows up in it at once.
  const [notes, setNotes] = useState<{ open: boolean; refresh: number; noteId: number | null; openSeq: number }>({ open: false, refresh: 0, noteId: null, openSeq: 0 });
  const [lastAdded, setLastAdded] = useState<number | null>(null);
  /** The passages highlighted in this copy, from the goal's notebook. */
  const readHighlights = (slug: string) =>
    api
      .getGoalNotebook(slug)
      .then((book) => {
        setNotebookId(book.notebook.id);
        setHighlights(book.notes.filter((n) => n.quote && n.origin?.kind === "resource" && n.origin.resourceId === sourceId));
      })
      .catch(() => {});
  const body = useRef<HTMLDivElement | null>(null);
  const [bookmark, setBookmark] = useState<api.Bookmark | null>(null);
  const [bookmarkFallback, setBookmarkFallback] = useState(false);
  useEffect(() => setBookmarkFallback(false), [goto?.seq, find]);
  const [frame, setFrame] = useState<OriginalControls | null>(null);
  /** The page as it looks is asked for; it shows when the copy has it. */
  const [wantsOriginal, setWantsOriginal] = useState<boolean | null>(null);
  // The original of pasted text is only its first reading, before any edit: it shows when it is picked.
  // (A PDF's original is its pages.)
  const original = !!data?.snapshot.original && !data.snapshot.pdf && (wantsOriginal ?? (data.snapshot.via === "link" && opensAsOriginal()));
  /** A PDF kept with its file (GU1a, PD1) opens as its pages; **Text** shows the copy, and an edit of it not saved yet. */
  const [wantsPages, setWantsPages] = useState(!editing);
  const pages = (wantsPages || !!data?.snapshot.scan) && !!data?.snapshot.pdf;
  const pagesShown = useRef(false);
  pagesShown.current = pages;
  /** The original across the window's full width, not the page's column. */
  const [fullWidth, setFullWidth] = useState(opensFullWidth);
  /** Where words were selected on the original that the saved copy doesn't have. */
  const [notInCopy, setNotInCopy] = useState<WindowPlace | null>(null);
  /** A note picked in the notebook beside the original: its passage is gone to. */
  const [askedNote, setAskedNote] = useState<{ id: number; quote: string; seq: number } | null>(null);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    api
      .getSnapshot(sourceId)
      .then(async (d) => {
        if (!live) return;
        setBookmark(d.bookmark);
        setData(d);
        const book = await api.getGoalNotebook(d.source.goalSlug).catch(() => null);
        if (!live || !book) return;
        setNotebookId(book.notebook.id);
        setHighlights(book.notes.filter((n) => n.quote && n.origin?.kind === "resource" && n.origin.resourceId === sourceId));
      })
      .catch((e) => live && setError((e as Error).message));
    api
      .getCopyChanges(sourceId)
      .then((c) => {
        if (!live) return;
        setCopyState(stateOf(c));
        setReplay(c.replay);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sourceId]);

  // A selection inside the article offers "Add note" by it.
  useEffect(() => {
    const inside = (n: Node | null | undefined) => !!n && !!body.current?.contains(n);
    const onSelect = () => {
      // On a PDF's pages, their own handler says what is selected.
      if (pagesShown.current) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !body.current) return setPick(null);
      // The part of the selection that's in the article (a triple click on the last paragraph ends just outside it).
      const range = sel.getRangeAt(0).cloneRange();
      if (!inside(range.startContainer) && !inside(range.endContainer)) return setPick(null);
      if (!inside(range.startContainer)) range.setStart(body.current, 0);
      if (!inside(range.endContainer)) range.setEnd(body.current, body.current.childNodes.length);
      // A formula in the selection is kept as its TeX, as the copy has it.
      const text = squash(selectionText(range));
      const r = range.getBoundingClientRect();
      if (text.length < 3 || (r.width === 0 && r.height === 0) || r.bottom < 0 || r.top > window.innerHeight) return setPick(null);
      // x is the middle of the selection: the buttons are centered on it when shown, however many there are.
      setPick({ text: text.slice(0, 4000), x: r.left + r.width / 2, y: Math.max(8, r.top - 40), top: r.top, bottom: r.bottom, blocks: blocksOfSelection(body.current, range) });
    };
    // The buttons sit by the selection, so they go when the text moves under them. Something else
    // scrolling (the tutor's panel following a reply) leaves them where they are.
    const hide = (e: Event) => {
      const moved = e.target;
      // The page or a container of the article scrolled, or something inside the article did (a wide formula or code block).
      if (moved === document || (moved instanceof Node && !!body.current && (moved.contains(body.current) || body.current.contains(moved)))) setPick(null);
    };
    document.addEventListener("selectionchange", onSelect);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("selectionchange", onSelect);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);
  // Opened at a passage: bring it into view and point it out for a moment.
  // The passage starts at a block, or partway into one: look for as much of its first line as possible
  // before settling for less (a short start like "Example" is in many blocks).
  const found = (() => {
    if (!data || !find) return -1;
    const lines = find.split("\n").filter((l) => l.trim());
    for (const probe of [lines[0]?.slice(0, 200), lines[0]?.slice(0, 60), lines[1]?.slice(0, 200)]) {
      if (!probe || probe.length < 12) continue;
      const at = data.snapshot.blocks.findIndex((b) => blockHolds(b, probe));
      if (at >= 0) return at;
    }
    return lines[0] ? data.snapshot.blocks.findIndex((b) => blockHolds(b, lines[0]!)) : -1;
  })();
  const loaded = !!data;
  useEffect(() => {
    // Asked for a section instead: that wins over a passage found earlier.
    if (bookmarkFallback || original || pages || found < 0 || (goto && goto.block !== null)) return;
    const el = body.current?.children[found];
    el?.scrollIntoView({ block: "center" });
  }, [found, goto?.seq, original, pages]);
  // Opened at the heading its "where to look" names (RL1b): only a heading, so words that merely mention it don't count.
  useEffect(() => {
    if (original || pages || !data || find || bookmark || goto?.block != null || !heading) return;
    const key = (t: string) => t.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const asked = key(heading);
    if (!asked) return;
    const at = data.snapshot.blocks.findIndex((b) => b.type === "heading" && (key(b.text) === asked || key(b.text).startsWith(`${asked} `)));
    if (at >= 0) body.current?.children[at]?.scrollIntoView({ block: "start" });
  }, [loaded, heading, original, pages]);
  // A section picked in a space's contents: the block it starts at goes to the top.
  useEffect(() => {
    if (bookmarkFallback || original || !goto || goto.block === null || !loaded) return;
    (body.current?.children[goto.block] ?? body.current)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [goto?.seq, loaded, original]);
  // Where the learner is, for the tutor (RT1): the block at the top of the view, measured at most once a frame while
  // the page or the article's own container scrolls. Another panel scrolling (the tutor's) isn't the learner moving.
  const placeTo = useRef(onPlace);
  placeTo.current = onPlace;
  useEffect(() => {
    if (!loaded) return;
    // On the original the place isn't known: an earlier one in the reader isn't sent as if it were where they are.
    if (original || pages) return void placeTo.current?.(null);
    let frame = 0;
    const report = () => {
      frame = 0;
      const at = blockInView(body.current);
      if (at !== null) placeTo.current?.(at);
    };
    const onScroll = (e: Event) => {
      const moved = e.target;
      const article = body.current;
      const aroundArticle = moved === document || (moved instanceof Node && !!article && moved.contains(article));
      if (aroundArticle && !frame) frame = requestAnimationFrame(report);
    };
    report();
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      cancelAnimationFrame(frame);
    };
  }, [loaded, original, pages]);
  // In the text, no page is on screen.
  useEffect(() => {
    if (!pages) onPage?.(null);
  }, [pages]);
  useEffect(() => {
    if (marksVersion && data) void readHighlights(data.source.goalSlug);
  }, [marksVersion]);
  // Changed outside the reader: the copy and its changes are read again, where the learner is.
  useEffect(() => {
    if (!copyChanged) return;
    let live = true;
    Promise.all([api.getSnapshot(sourceId), api.getCopyChanges(sourceId)])
      .then(([d, c]) => {
        if (!live) return;
        setData(d);
        setCopyState(stateOf(c));
        setReplay(c.replay);
        setViewing(null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [copyChanged]);
  // Asked from outside (a change in the tutor's conversation): the versions menu opens.
  useEffect(() => {
    if (versionsAsked) setVersionsOpen(true);
  }, [versionsAsked]);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), 6000);
    return () => clearTimeout(t);
  }, [said]);

  // A marked passage that has your own words on it shows a note marker; pointing at it shows the
  // words, and clicking it opens the note (NB6). The passage's background is the reader's own mark.
  const copyVersion = useMemo(() => (data ? `${data.source.id}:${fingerprint(JSON.stringify(data.snapshot.blocks.map((b) => [b.type, b.level, b.text, b.styles])))}` : ""), [data]);
  const noteMarks = useNoteMarks(
    body,
    // A passage highlighted in this copy (it has its anchor) is reported when it can't be found any more.
    now.marked.map((n) => ({ id: n.id, quote: n.quote, text: n.origin?.by === "tutor" ? "" : n.text, anchor: n.origin?.anchor ?? null, expected: !!n.origin?.anchor })),
    { paint: false, onOpen: (noteId) => (onOpenNote ? onOpenNote(noteId) : setNotes((n) => ({ open: true, refresh: n.refresh + 1, noteId, openSeq: n.openSeq + 1 }))), version: copyVersion },
  );

  // The original (OV3): its notes and what to go to, in the words its frame looks for.
  const copy = useMemo(() => lettersOfCopy(data?.snapshot.blocks ?? []), [data]);
  const pageNotes = useMemo(
    () => [
      ...now.marked.map((n): PageNote => ({ id: n.id, quote: quoteForFrame(copy, n.quote ?? ""), words: n.origin?.by === "tutor" ? "" : n.text.trim() })),
      // (Notes are numbered from 1: the bookmark is 0.)
      ...(bookmark?.words ? [{ id: 0, quote: quoteForFrame(copy, bookmark.words), words: "", bookmark: { before: bookmark.before, after: bookmark.after } }] : []),
    ],
    [now, copy, bookmark],
  );
  const goesTo = (() => {
    if (askedNote) return { quotes: [askedNote.quote], seq: askedNote.seq };
    const seq = goto?.seq ?? 0;
    if (goto && goto.block !== null) return { quotes: sectionQuotes(copy.blocks, goto.block), seq };
    return find ? { quotes: [quoteForFrame(copy, find)], seq } : null;
  })();
  // Asked for from outside since: that wins over a note picked earlier.
  useEffect(() => setAskedNote(null), [goto?.seq, find]);
  /** On a PDF's pages (GU1a): a note picked in the notebook, else the passage asked for, is gone to on its page. */
  const [pagesNote, setPagesNote] = useState<{ text: string; seq: number } | null>(null);
  useEffect(() => setPagesNote(null), [goto?.seq, find]);
  const pagesFind = pagesNote ?? (goesTo?.quotes[0] ? { text: goesTo.quotes[0], or: goesTo.quotes[1], seq: goesTo.seq } : null);
  function widen(full: boolean) {
    setFullWidth(full);
    keepFullWidth(full);
  }

  function show(asOriginal: boolean, atBookmark = false) {
    setBookmarkFallback(atBookmark);
    setWantsOriginal(asOriginal);
    keepOpeningAs(asOriginal);
    setPick(null);
    setNotInCopy(null);
  }
  function selectOnOriginal(selection: { text: string; place: WindowPlace } | null) {
    setPick(null);
    setNotInCopy(null);
    // A letter or two is nothing to ask about.
    if (!selection || squash(selection.text).length < 3) return;
    // What the frame says is a claim: the words used are the copy's own.
    const words = wordsInCopy(copy, selection.text);
    if (!words) return setNotInCopy(selection.place);
    setPick({ text: squash(words.join(" ")).slice(0, 4000), y: Math.max(8, selection.place.top - 40), ...selection.place });
  }
  // Back in the reader for a note's words the original doesn't show.
  useEffect(() => {
    if (!original && !bookmarkFallback && askedNote) noteMarks.reveal(askedNote.id);
  }, [original]);

  const openNote = (noteId: number) => (onOpenNote ? onOpenNote(noteId) : setNotes((n) => ({ open: true, refresh: n.refresh + 1, noteId, openSeq: n.openSeq + 1 })));

  /** Bookmark the selected words: one a link, so it takes the place of one before. */
  async function bookmarkPick(picked: NonNullable<typeof pick>) {
    if (!data) return;
    // What is around them, read now: the selection is still there.
    let around = { before: "", after: "" };
    const sel = window.getSelection();
    if (original) around = (await frame?.where()) ?? around;
    else if (body.current && sel && sel.rangeCount > 0) around = anchorOf(body.current, sel.getRangeAt(0)) ?? around;
    setPick(null);
    window.getSelection()?.removeAllRanges();
    try {
      const saved = await api.putBookmark(data.source.id, data.source.url, { words: picked.text, before: around.before, after: around.after, block: picked.blocks?.from ?? null, fraction: 0, page: null });
      setBookmark(saved.bookmark);
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    }
  }
  /** A note on a passage was saved (NB5): it is marked in the text, and the notebook beside it shows it. */
  function noted({ doc: _doc, ...note }: Note) {
    setNoting(null);
    // In another notebook than this goal's, it isn't one of this copy's marks here.
    if (note.notebookId === notebookId) setHighlights((h) => [...h, note]);
    setLastAdded(note.notebookId === notebookId ? note.id : null);
    setNotes((n) => (n.open ? { ...n, refresh: n.refresh + 1 } : n));
    onNoted?.();
    setSaid({ ok: true, text: "Added to your notebook" });
  }
  /** The copy changed here (the old copy's changes made again, or a version restored). */
  function changed(snapshot: Snapshot, state: CopyState, text = "Your copy is changed") {
    setData((d) => (d ? { ...d, snapshot } : d));
    setCopyState(stateOf(state));
    setViewing(null);
    setLastAdded(null);
    setSaid({ ok: true, text, undo: true });
    onCopyChanged?.();
  }
  async function editText() {
    if (!data) return;
    try {
      setEditing(await api.getCopyText(data.source.id));
      setViewing(null);
      setVersionsOpen(false);
      setPick(null);
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    }
  }
  function endEdit() {
    drafts.delete(sourceId);
    setEditing(null);
  }
  /** Undo the last change, a restore too. */
  async function undo() {
    if (!data || undoing || !copyState.version) return;
    setUndoing(true);
    try {
      const back = await api.undoCopyChange(data.source.id, copyState.version);
      setData((d) => (d ? { ...d, snapshot: back.snapshot } : d));
      setCopyState(stateOf(back));
      setSaid({ ok: true, text: "Change undone" });
      onCopyChanged?.();
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      setUndoing(false);
    }
  }
  /** A version's text, in place of the copy (RT6). */
  async function viewVersion(id: number) {
    if (!data) return;
    const version = copyState.versions.find((v) => v.id === id);
    if (!version) return;
    try {
      setViewing({ version, blocks: await api.getCopyVersion(data.source.id, id) });
      setVersionsOpen(false);
      // A version is of the text: it shows in place of that, not under a PDF's pages.
      setWantsPages(false);
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    }
  }
  /** Put back a version, as a version of its own: Undo takes it back. */
  async function restore(id: number) {
    if (!data || undoing || !copyState.version) return;
    setUndoing(true);
    try {
      const back = await api.restoreCopyVersion(data.source.id, id, copyState.version);
      changed(back.snapshot, back, "Version restored");
      setVersionsOpen(false);
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      setUndoing(false);
    }
  }
  /** Make it, on the old copy's changes that still fit (RT4). */
  async function makeReplay() {
    if (!data || !replay) return;
    setReplaying(true);
    try {
      const made = await api.replayCopyChanges(data.source.id, replay.version);
      changed(made.snapshot, made);
      setReplay(null);
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      setReplaying(false);
    }
  }
  async function leaveReplay() {
    if (!data) return;
    setReplay(null);
    await api.leaveCopyChanges(data.source.id).catch((e) => setSaid({ ok: false, text: (e as Error).message }));
  }
  async function refresh() {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      await api.refreshSnapshot(data.source.id);
      setData(await api.getSnapshot(data.source.id));
      // A new copy starts without the old one's changes: those that still fit are offered again (RT4).
      const fresh = await api.getCopyChanges(data.source.id);
      setCopyState(stateOf(fresh));
      setReplay(fresh.replay);
      setVersionsOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <section className="page reader">
        {!embedded && <div className="page-head"><button type="button" className="btn ghost small" onClick={onBack}>← Back</button></div>}
        {error ? <p className="error-text" role="alert">{error}</p> : <p className="muted thinking">Opening your saved copy…</p>}
      </section>
    );
  }
  const { source, snapshot } = data;
  const marks = placeMarks(snapshot.blocks, now.marked);
  const changeMarks = marksByBlock(copyState.marks);
  /** A changed block's mark in the margin, with what it read before (RT3). */
  const changeMark = (i: number) => (changeMarks.has(i) ? <ChangeMark before={changeMarks.get(i)!} /> : null);
  const when = published(snapshot.published);
  const at = (i: number) => {
    const names: string[] = [];
    if (i === found && !(goto && goto.block !== null)) names.push("reader-found");
    if (changeMarks.has(i)) names.push("reader-changed");
    if (snapshot.blocks[i]?.tutor) names.push("reader-tutor");
    return names.length ? names.join(" ") : undefined;
  };
  /** A block whose words are the tutor's, written or reworded when asked (RT8): said on hover. */
  const tutorTitle = (i: number) => (snapshot.blocks[i]?.tutor ? TUTOR_WORDS : undefined);
  return (
    <section className={`page reader ${notes.open ? "with-notes" : ""} ${original ? "as-original" : ""} ${pages ? "as-pages" : ""} ${original && fullWidth ? "full-width" : ""}`}>
      <div className="page-head">
        <div className="head-row">
          {!embedded && <button type="button" className="btn ghost small" onClick={onBack}>← Back</button>}
          {snapshot.original && !snapshot.pdf && !editing && <ViewSwitch original={original} onPick={show} />}
          {snapshot.pdf && !snapshot.scan && !editing && (
            <ViewSwitch
              original={pages}
              labels={["Pages", "Text"]}
              onPick={(asPages) => {
                setWantsPages(asPages);
                setPick(null);
                setNotInCopy(null);
              }}
            />
          )}
          {copyState.versions.length > 0 && !snapshot.scan && !editing && (
            <VersionsMenu
              versions={copyState.versions}
              open={versionsOpen}
              about={copyAbout(snapshot)}
              leftOut={snapshot.leftOut}
              busy={undoing || busy}
              saveNew={
                source.url && (
                  // Text the learner pasted (often because the page couldn't be downloaded) isn't replaced without asking.
                  <ConfirmButton className="btn ghost small" disabled={busy} skip={snapshot.via !== "paste"} ask="Replace the text you pasted with a copy downloaded from the link?" yes="Replace it" onConfirm={() => void refresh()}>
                    {busy ? "Saving a new copy…" : "Save a new copy from the page"}
                  </ConfirmButton>
                )
              }
              onToggle={() => setVersionsOpen((o) => !o)}
              onView={(id) => void viewVersion(id)}
              onRestore={(id) => void restore(id)}
            />
          )}
          {original && (
            <button type="button" className="btn ghost small" onClick={() => widen(!fullWidth)}>
              {fullWidth ? "Narrow" : "Full width"}
            </button>
          )}
          <span className="row-end">
            {editable && snapshot.via === "paste" && !original && !pages && !editing && <button type="button" className="btn ghost small" onClick={() => void editText()}>Edit text</button>}
            {!embedded && highlights.length > 0 && <button type="button" className="btn ghost small" onClick={onNotebooks}>{highlights.length === 1 ? "1 highlight" : `${highlights.length} highlights`} in your notebook</button>}
            {source.url && <a {...appLink} className="btn ghost small" href={source.url} target="_blank" rel="noreferrer noopener">Open on the web</a>}
            {!embedded && notebookId && <button type="button" className="btn secondary small" onClick={() => setNotes((n) => ({ ...n, open: !n.open }))}>Notes</button>}
          </span>
        </div>
        {/* In a space the page around the reader names the document. */}
        {!embedded && <h1>{snapshot.title}</h1>}
        <p className="muted">{[snapshot.byline, embedded ? null : snapshot.site, snapshot.tutor ? "Written by the tutor" : null, when].filter(Boolean).join(" · ")}</p>
        {snapshot.scan && <p className="muted reader-scan">A scan: its pages are pictures, with no text to select or note.</p>}
        {replay && <ReplayOfferView replay={replay} busy={replaying} onMake={() => void makeReplay()} onLeave={() => void leaveReplay()} />}
        <TakenOutHighlights highlights={now.takenOut} />
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {original && (
        <OriginalPage
          key={`${source.id}:${snapshot.retrievedAt}`}
          src={api.originalPageUrl(source.id, snapshot.retrievedAt)}
          title={snapshot.title}
          notes={pageNotes}
          find={goesTo}
          onControls={setFrame}
          onSelect={selectOnOriginal}
          onOpenNote={openNote}
          onShowInReader={(atBookmark) => show(false, atBookmark)}
        />
      )}
      {pages && (
        <PdfPages
          src={api.pdfUrl(source.id)}
          title={snapshot.title}
          startPage={firstPageOf(heading)}
          find={pagesFind}
          onSelect={selectOnOriginal}
          onPage={(page) => {
            onPage?.(page);
            onPlace?.(page === null ? null : (snapshot.pageBlocks?.[page - 1] ?? null));
          }}
          bookmark={{
            mark: bookmark,
            save: async (page) => {
              const saved = await api.putBookmark(source.id, source.url, { page, block: null, fraction: 0, words: "", before: "", after: "" });
              setBookmark(saved.bookmark);
            },
            clear: async () => {
              await api.clearBookmark(source.id);
              setBookmark(null);
            },
          }}
          onShowText={snapshot.scan ? undefined : () => setWantsPages(false)}
        />
      )}
      {(original || pages) && notInCopy && (
        <p className="ask-selection original-not-in-copy" role="status" style={{ left: Math.max(8, Math.min(notInCopy.x - 160, window.innerWidth - 336)), top: Math.max(90, notInCopy.top - 8) }}>
          These words aren't in your saved copy, which leaves some of a page out, so they can't be asked about or noted.
        </p>
      )}
      {viewing && <VersionView version={viewing.version} blocks={viewing.blocks} busy={undoing} onRestore={() => void restore(viewing.version.id)} onClose={() => setViewing(null)} />}
      {editing && !viewing && (
        <CopyTextEditor
          text={editing.text}
          written={editing.draft ?? editing.text}
          onWrite={(draft) => drafts.set(source.id, { ...editing, draft })}
          onSave={async (text) => {
            const saved = await api.putCopyText(source.id, text, editing.version);
            changed(saved.snapshot, saved, "Your edit is saved");
            endEdit();
          }}
          onCancel={endEdit}
        />
      )}
      <div className="panel reader-body" ref={body} hidden={original || pages || !!viewing || !!editing}>
        {snapshot.blocks.map((b, i) => {
          if (b.type === "table") return <ReaderTable key={i} className={at(i)} title={tutorTitle(i)} block={b} spans={marks.get(i)} mark={changeMark(i)} render={(text, spans, styles) => rendered({ ...b, text, ...(styles ? { styles } : {}) }, spans)} />;
          const text = (
            <>
              {changeMark(i)}
              {rendered(b, marks.get(i), b.type !== "code")}
            </>
          );
          if (b.type === "figure") return <ReaderFigure key={i} className={at(i)} mark={changeMark(i)} block={b} sourceId={source.id} version={snapshot.retrievedAt} />;
          if (b.type === "code" && b.lang === "figure") {
            return (
              <div key={i} className={at(i)} title={tutorTitle(i)}>
                {changeMark(i)}
                <FigureBlock block={b.text.trim()} />
              </div>
            );
          }
          return <BlockText key={i} block={b} className={at(i)} title={tutorTitle(i)}>{text}</BlockText>;
        })}
      </div>
      {!pages && !viewing && (
        <ReadingBookmark
          key={source.id}
          source={source}
          mark={bookmark}
          onClear={() => setBookmark(null)}
          article={body}
          original={original}
          frame={frame}
          requested={!!goesTo && !bookmarkFallback}
          version={copyVersion}
          marked={now}
        />
      )}
      {/* While a note is being written, a new selection doesn't offer to replace it. */}
      {pick && notebookId && !noting && (
        <div className="ask-selection" style={{ left: Math.max(8, Math.min(pick.x - (onAsk ? 190 : 70), window.innerWidth - (onAsk ? 500 : 270))), top: pick.y }} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
          {onAsk &&
            ([["Ask the tutor", false], ["Explain simply", true]] as const).map(([label, explain]) => (
              <button
                key={label}
                type="button"
                className={`btn small ${explain ? "secondary" : ""}`}
                onClick={() => {
                  onAsk(pick.text, explain);
                  setPick(null);
                  window.getSelection()?.removeAllRanges();
                }}
              >
                {label}
                {explain && askCost && <span className="ask-cost">{askCost}</span>}
              </button>
            ))}
          <button
            type="button"
            className={`btn small ${onAsk ? "secondary" : ""}`}
            onClick={() => {
              // Where in the copy it is, worked out now (the selection is still there).
              const sel = window.getSelection();
              const anchor = body.current && sel && sel.rangeCount > 0 && body.current.contains(sel.anchorNode) && body.current.contains(sel.focusNode) ? anchorOf(body.current, sel.getRangeAt(0)) : null;
              setNoting({ text: pick.text, x: pick.x, top: pick.top, bottom: pick.bottom, anchor, tutor: holdsTutorWords(snapshot.blocks, pick.blocks) });
              setPick(null);
            }}
          >
            Add note
          </button>
          {/* A PDF's pages keep no bookmark yet (BM2). */}
          {!pages && (
            <button type="button" className="btn small secondary" onClick={() => void bookmarkPick(pick)}>
              <LuBookmark aria-hidden="true" />
              Bookmark
            </button>
          )}
        </div>
      )}
      <NoteChoices at={noteMarks.choices} onOpen={(noteId) => (onOpenNote ? onOpenNote(noteId) : setNotes((n) => ({ open: true, refresh: n.refresh + 1, noteId, openSeq: n.openSeq + 1 })))} onClose={noteMarks.closeChoices} />
      {noteMarks.tip && <div className="note-mark-tip" role="tooltip" style={{ left: Math.max(8, Math.min(noteMarks.tip.x + 12, window.innerWidth - 300)), top: Math.min(noteMarks.tip.y + 18, window.innerHeight - 110) }}>{noteMarks.tip.text}</div>}
      {noting && notebookId && data && (
        <HighlightNote
          key={noting.text}
          quote={noting.text}
          at={noting}
          notebookId={notebookId}
          origin={{ kind: "resource", label: highlightLabel(data.source.title, noting.tutor), resourceId: data.source.id, ...(noting.anchor ? { anchor: noting.anchor } : {}) }}
          onSaved={noted}
          onCancel={() => setNoting(null)}
        />
      )}
      {said && (
        <div className="toast note-added" role="status">
          {said.ok ? <span className="toast-text"><strong>{said.text}</strong></span> : <span className="error-text">{said.text}</span>}
          {said.undo && copyState.versions.length > 1 && <button type="button" className="btn ghost small" disabled={undoing} onClick={() => void undo()}>Undo</button>}
          {said.ok && lastAdded !== null && (
            <button type="button" className="btn ghost small" onClick={() => (onOpenNote ? onOpenNote(lastAdded) : setNotes((n) => ({ open: true, refresh: n.refresh + 1, noteId: lastAdded, openSeq: n.openSeq + 1 })))}>Open</button>
          )}
        </div>
      )}
      {notebookId && notes.open && (
        <aside className="tutor notes-drawer" aria-label="Notes">
          <div className="head-row">
            <strong>Notes</strong>
            <button type="button" className="btn ghost small" onClick={() => setNotes((n) => ({ ...n, open: false }))}>Close</button>
          </div>
          <div className="notes-drawer-body">
            <NotebookPane
              notebookId={notebookId}
              refresh={notes.refresh}
              openNoteId={notes.noteId}
              openSeq={notes.openSeq}
              compact
              footer
              onChanged={() => data && void readHighlights(data.source.goalSlug)}
              notFound={new Set(noteMarks.missing)}
              takenOut={new Set(now.takenOut.map((n) => n.id))}
              onShow={(note) => {
                // A passage of this copy: brought into view here.
                if (pages && note.quote && note.origin?.kind === "resource" && note.origin.resourceId === data?.source.id) {
                  setPagesNote((a) => ({ text: note.quote!, seq: (a?.seq ?? 1_000_000) + 1 }));
                  return;
                }
                if (original && note.quote && note.origin?.kind === "resource" && note.origin.resourceId === data?.source.id) {
                  setAskedNote((a) => ({ id: note.id, quote: quoteForFrame(copy, note.quote!), seq: (a?.seq ?? 1_000_000) + 1 }));
                  return;
                }
                if (note.origin?.kind === "resource" && note.origin.resourceId === data?.source.id && noteMarks.reveal(note.id)) return;
                return "That passage isn't in this document: open it from the Notebooks page.";
              }}
            />
          </div>
        </aside>
      )}
    </section>
  );
}
