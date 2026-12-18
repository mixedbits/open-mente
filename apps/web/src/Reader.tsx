import { HighlightNote } from "./HighlightNote.tsx";
import { ConfirmButton } from "./Confirm.tsx";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import katex from "katex";
import * as api from "./api.ts";
import { NotebookPane } from "./Notebooks.tsx";
import { selectionText } from "./selection.ts";
import { anchorOf, fingerprint, useNoteMarks, type Anchor } from "./marks.ts";
import { NoteChoices } from "./NoteChoices.tsx";
import { OriginalPage, type PageNote } from "./OriginalPage.tsx";
import { keepFullWidth, keepOpeningAs, lettersOfCopy, opensAsOriginal, opensFullWidth, quoteForFrame, sectionQuotes, wordsInCopy, type WindowPlace } from "./originalPage.ts";
import { blockHolds, blockOfHighlight, ReaderTable, spanInTable } from "./ReaderTable.tsx";
import { ChangesLine, FixProposalView, FixText } from "./FixText.tsx";
import { CleanUpForm, CleanUpLine, ReplayOfferView } from "./CleanUp.tsx";
import { ChangeMark, ChangesList, highlightsNow, marksByBlock, TakenOutHighlights } from "./CopyChanges.tsx";
import { costText, modelsText } from "./CostEstimate.tsx";
import type { ChangeOffer, CleanUpStatus, CopyState, Estimate, Note, NoteSummary, ReplayOffer, Snapshot } from "./api.ts";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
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
      if (a > pos) out.push(plain(text.slice(pos, a)));
      out.push(<mark key={`m${a}`}>{plain(text.slice(a, b))}</mark>);
      pos = b;
    }
    if (pos < end) out.push(plain(text.slice(pos, end)));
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

/** Reader (the clean copy) or Original (the page as it looks, OV3). */
function ViewSwitch({ original, onPick }: { original: boolean; onPick: (original: boolean) => void }) {
  return (
    <div className="segmented" role="tablist" aria-label="How to show the page">
      <button type="button" role="tab" aria-selected={!original} className={original ? "" : "active"} onClick={() => onPick(false)}>Reader</button>
      <button type="button" role="tab" aria-selected={original} className={original ? "active" : ""} onClick={() => onPick(true)}>Original</button>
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
const NO_CHANGES: CopyState = { changes: [], version: null, marks: [], found: [] };
/** The copy's state alone, from a reply that carries more (the copy, offers). */
const stateOf = ({ changes, version, marks, found }: CopyState): CopyState => ({ changes, version, marks, found });

/**
 * The reader (RD1): a resource's saved copy, to read and highlight in. A highlight becomes a quote
 * card in the goal's notebook, linked to this resource; the gateway keeps it only if the passage is
 * really in the copy.
 */
export function Reader({
  sourceId,
  find: findAsked = null,
  goto = null,
  embedded = false,
  marksVersion = 0,
  copyChanged = 0,
  onCopyChanged,
  onNoted,
  onAsk,
  askCost = null,
  onPlace,
  onOpenNote,
  onBack,
  onNotebooks,
}: {
  sourceId: number;
  /** A passage to scroll to and point out (a note's). */
  find?: string | null;
  /** Where to bring the text to (`seq` changes with each request): a block of the copy to put at the top, or `find` again. */
  goto?: { block: number | null; seq: number } | null;
  /** Inside a research space: the page around it has the way back and the notebook, so the reader shows neither. */
  embedded?: boolean;
  /** Changes when the notebook changed outside the reader: the marks are read again. */
  marksVersion?: number;
  /** Changes when the copy was changed outside the reader (a change asked for in the conversation, RT3): it is read again. */
  copyChanged?: number;
  /** The copy was changed here (made, or undone). */
  onCopyChanged?: () => void;
  /** A highlight was added. */
  onNoted?: () => void;
  /** In a space: take the selected passage to the tutor, to ask about it or to have it explained simply. */
  onAsk?: (text: string, explain: boolean) => void;
  /** What a question to the tutor costs, to show on "Explain simply", which asks at once. */
  askCost?: string | null;
  /** Where the learner is (RT1): the block of the copy at the top of the view, as it changes. */
  onPlace?: (block: number) => void;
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
  /** The changes made to the copy (RT2), and, in a research space, what Fix the text costs. */
  const [copyState, setCopyState] = useState<CopyState>(NO_CHANGES);
  const changes = copyState.changes;
  /** The list of the copy's changes is open (RT3). */
  const [listing, setListing] = useState(false);
  /** The highlights as the changed copy has them: found again at their words now, or kept apart when their passage was taken out (RT3). */
  const now = useMemo(() => highlightsNow(highlights, copyState.found), [highlights, copyState.found]);
  /** A passage to point out: a highlight's is looked for at its words now, when a change made it be found again. */
  const find = (() => {
    const note = findAsked === null ? undefined : highlights.find((n) => n.quote === findAsked);
    const again = note ? copyState.found.find((f) => f.noteId === note.id) : undefined;
    return again?.quote ?? findAsked;
  })();
  const [fixOffer, setFixOffer] = useState<{ estimate: Estimate | null } | null>(null);
  /** A selection being fixed: its dialog stays open while the page scrolls or the selection goes. */
  const [fixing, setFixing] = useState<{ range: { from: number; to: number }; quote: string; x: number; top: number; bottom: number } | null>(null);
  const [undoing, setUndoing] = useState(false);
  /** In a research space (RT4): the clean-up's estimate and where it is; what to clean is being asked, or its proposal is open. */
  const [cleanUp, setCleanUp] = useState<{ offer: ChangeOffer | null; status: CleanUpStatus | null } | null>(null);
  const [cleanUpOpen, setCleanUpOpen] = useState<"ask" | "proposal" | null>(null);
  const [makingCleanUp, setMakingCleanUp] = useState(false);
  /** The old copy's changes offered to this one (RT4), and Make it on them under way. */
  const [replay, setReplay] = useState<ReplayOffer | null>(null);
  const [replaying, setReplaying] = useState(false);
  /** A passage being noted: its editor stays open while the page scrolls or the selection goes. */
  const [noting, setNoting] = useState<{ text: string; x: number; top: number; bottom: number; anchor: Anchor | null } | null>(null);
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
  /** The page as it looks is asked for; it shows when the copy has it. */
  const [wantsOriginal, setWantsOriginal] = useState(opensAsOriginal);
  const original = wantsOriginal && !!data?.snapshot.original;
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
        setFixOffer(c.fix);
        setCleanUp(c.cleanUp);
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
      // x is the middle of the selection: the buttons are centred on it when shown, however many there are.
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
    if (original || found < 0 || (goto && goto.block !== null)) return;
    const el = body.current?.children[found];
    el?.scrollIntoView({ block: "center" });
  }, [found, goto?.seq, original]);
  // A section picked in a space's contents: the block it starts at goes to the top.
  useEffect(() => {
    if (original || !goto || goto.block === null || !loaded) return;
    (body.current?.children[goto.block] ?? body.current)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [goto?.seq, loaded, original]);
  // Where the learner is, for the tutor (RT1): the block at the top of the view, measured at most once a frame while
  // the page or the article's own container scrolls. Another panel scrolling (the tutor's) isn't the learner moving.
  const placeTo = useRef(onPlace);
  placeTo.current = onPlace;
  useEffect(() => {
    if (!loaded || original) return;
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
  }, [loaded, original]);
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
        setCleanUp(c.cleanUp);
        setReplay(c.replay);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [copyChanged]);
  // A clean-up running is asked how far it is, every second or so, until it is ready (RT4).
  const cleaning = cleanUp?.status?.state === "running";
  useEffect(() => {
    if (!cleaning) return;
    let live = true;
    const t = setInterval(() => {
      api
        .getCleanUp(sourceId)
        .then((status) => live && setCleanUp((c) => (c ? { ...c, status } : c)))
        .catch(() => {});
    }, 1000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [cleaning, sourceId]);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), 6000);
    return () => clearTimeout(t);
  }, [said]);

  // A marked passage that has your own words on it shows a note marker; pointing at it shows the
  // words, and clicking it opens the note (NB6). The passage's background is the reader's own mark.
  const copyVersion = useMemo(() => (data ? `${data.source.id}:${fingerprint(data.snapshot.blocks.map((b) => b.text).join("\n"))}` : ""), [data]);
  const noteMarks = useNoteMarks(
    body,
    // A passage highlighted in this copy (it has its anchor) is reported when it can't be found any more.
    now.marked.map((n) => ({ id: n.id, quote: n.quote, text: n.origin?.by === "tutor" ? "" : n.text, anchor: n.origin?.anchor ?? null, expected: !!n.origin?.anchor })),
    { paint: false, onOpen: (noteId) => (onOpenNote ? onOpenNote(noteId) : setNotes((n) => ({ open: true, refresh: n.refresh + 1, noteId, openSeq: n.openSeq + 1 }))), version: copyVersion },
  );

  // The original (OV3): its notes and what to go to, in the words its frame looks for.
  const copy = useMemo(() => lettersOfCopy(data?.snapshot.blocks ?? []), [data]);
  const pageNotes = useMemo(
    () => now.marked.map((n): PageNote => ({ id: n.id, quote: quoteForFrame(copy, n.quote ?? ""), words: n.origin?.by === "tutor" ? "" : n.text.trim() })),
    [now, copy],
  );
  const goesTo = (() => {
    if (askedNote) return { quotes: [askedNote.quote], seq: askedNote.seq };
    const seq = goto?.seq ?? 0;
    if (goto && goto.block !== null) return { quotes: sectionQuotes(copy.blocks, goto.block), seq };
    return find ? { quotes: [quoteForFrame(copy, find)], seq } : null;
  })();
  // Asked for from outside since: that wins over a note picked earlier.
  useEffect(() => setAskedNote(null), [goto?.seq, find]);
  function widen(full: boolean) {
    setFullWidth(full);
    keepFullWidth(full);
  }

  function show(asOriginal: boolean) {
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
    if (!original && askedNote) noteMarks.reveal(askedNote.id);
  }, [original]);

  const openNote = (noteId: number) => (onOpenNote ? onOpenNote(noteId) : setNotes((n) => ({ open: true, refresh: n.refresh + 1, noteId, openSeq: n.openSeq + 1 })));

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
  /** Make it was clicked: the copy as changed. A clean-up proposed for the copy before is for it no longer. */
  function changed(snapshot: Snapshot, state: CopyState) {
    setData((d) => (d ? { ...d, snapshot } : d));
    setCopyState(stateOf(state));
    readCleanUp();
    setFixing(null);
    setLastAdded(null);
    setSaid({ ok: true, text: "Your copy is changed", undo: true });
    onCopyChanged?.();
  }
  /** Undo the last change, or, with `all`, every change (RT3): the copy as first read. */
  async function undo(all = false) {
    if (!data || undoing || !copyState.version) return;
    setUndoing(true);
    try {
      const back = all ? await api.undoAllCopyChanges(data.source.id, copyState.version) : await api.undoCopyChange(data.source.id, copyState.version);
      setData((d) => (d ? { ...d, snapshot: back.snapshot } : d));
      setCopyState(stateOf(back));
      readCleanUp();
      setSaid({ ok: true, text: all ? "All changes undone: the copy is as first read" : "Change undone" });
      onCopyChanged?.();
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      setUndoing(false);
    }
  }
  /** The clean-up as the gateway has it now: after a change, one running was stopped, and one ready says it is out of date or is gone. */
  function readCleanUp() {
    setCleanUpOpen(null);
    if (!cleanUp) return;
    api
      .getCleanUp(sourceId)
      .then((status) => setCleanUp((c) => (c ? { ...c, status } : c)))
      .catch(() => {});
  }
  /** Cancel a clean-up running (no call starts after), or let go of one ready or failed. */
  async function stopCleanUp() {
    if (!data) return;
    setCleanUpOpen(null);
    setCleanUp((c) => (c ? { ...c, status: null } : c));
    await api.stopCleanUp(data.source.id).catch((e) => setSaid({ ok: false, text: (e as Error).message }));
  }
  /** Make it, on a clean-up's proposal. */
  async function makeCleanUp() {
    const status = cleanUp?.status;
    if (!data || status?.state !== "ready") return;
    setMakingCleanUp(true);
    try {
      const made = await api.makeCopyChange(data.source.id, status.proposal);
      changed(made.snapshot, made);
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      setMakingCleanUp(false);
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
      setCleanUp(fresh.cleanUp);
      setReplay(fresh.replay);
      setCleanUpOpen(null);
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
    return names.length ? names.join(" ") : undefined;
  };
  return (
    <section className={`page reader ${notes.open ? "with-notes" : ""} ${original ? "as-original" : ""} ${original && fullWidth ? "full-width" : ""}`}>
      <div className="page-head">
        <div className="head-row">
          {!embedded && <button type="button" className="btn ghost small" onClick={onBack}>← Back</button>}
          {snapshot.original && <ViewSwitch original={original} onPick={show} />}
          {original && (
            <button type="button" className="btn ghost small" onClick={() => widen(!fullWidth)}>
              {fullWidth ? "Narrow" : "Full width"}
            </button>
          )}
          <span className="row-end">
            {!embedded && highlights.length > 0 && <button type="button" className="btn ghost small" onClick={onNotebooks}>{highlights.length === 1 ? "1 highlight" : `${highlights.length} highlights`} in your notebook</button>}
            {source.url && <a className="btn ghost small" href={source.url} target="_blank" rel="noreferrer noopener">Open on the web</a>}
            {!embedded && notebookId && <button type="button" className="btn secondary small" onClick={() => setNotes((n) => ({ ...n, open: !n.open }))}>Notes</button>}
          </span>
        </div>
        {/* In a space the page around the reader names the document. */}
        {!embedded && <h1>{snapshot.title}</h1>}
        <p className="muted">{[snapshot.byline, embedded ? null : snapshot.site, when].filter(Boolean).join(" · ")}</p>
        <p className="hint reader-copy">
          {snapshot.via === "link" ? "A copy saved" : "Text you pasted"} on {day(snapshot.retrievedAt)} · {snapshot.words.toLocaleString()} words. Highlights and quotes use this copy, even if the page changes.{" "}
          {source.url && (
            // Text the learner pasted (often because the page couldn't be downloaded) isn't replaced without asking.
            <ConfirmButton className="link" disabled={busy} skip={snapshot.via !== "paste"} ask="Replace the text you pasted with a copy downloaded from the link?" yes="Replace it" onConfirm={() => void refresh()}>{busy ? "Saving a new copy…" : "Save a new copy"}</ConfirmButton>
          )}
          {!snapshot.original && snapshot.via === "link" && " Save a new copy to see the page as it looks."}
          <ChangesLine changes={changes} busy={undoing} onUndo={() => void undo()} onList={() => setListing((l) => !l)} />
          {cleanUp && (
            <CleanUpLine
              offer={cleanUp.offer}
              status={cleanUp.status}
              onOpen={() => setCleanUpOpen("ask")}
              onCancel={() => void stopCleanUp()}
              onSee={() => setCleanUpOpen("proposal")}
              onLeave={() => void stopCleanUp()}
            />
          )}
        </p>
        {listing && <ChangesList changes={changes} busy={undoing} onUndo={() => void undo()} onUndoAll={() => void undo(true)} onClose={() => setListing(false)} />}
        {cleanUp && cleanUpOpen === "ask" && !cleanUp.status && (
          <CleanUpForm
            sourceId={source.id}
            general={cleanUp.offer}
            onStarted={(status) => {
              setCleanUp((c) => (c ? { ...c, status } : c));
              setCleanUpOpen(null);
            }}
            onClose={() => setCleanUpOpen(null)}
          />
        )}
        {cleanUpOpen === "proposal" && cleanUp?.status?.state === "ready" && (
          <section className="panel copy-changes-list" aria-label="A clean-up of your copy">
            <FixProposalView proposal={cleanUp.status.proposal} busy={makingCleanUp} onMake={() => void makeCleanUp()} onClose={() => setCleanUpOpen(null)} />
          </section>
        )}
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
          onSelect={selectOnOriginal}
          onOpenNote={openNote}
          onShowInReader={() => show(false)}
        />
      )}
      {original && notInCopy && (
        <p className="ask-selection original-not-in-copy" role="status" style={{ left: Math.max(8, Math.min(notInCopy.x - 160, window.innerWidth - 336)), top: Math.max(90, notInCopy.top - 8) }}>
          These words aren't in your saved copy, which leaves some of a page out, so they can't be asked about or noted.
        </p>
      )}
      <div className="panel reader-body" ref={body} hidden={original}>
        {snapshot.blocks.map((b, i) => {
          if (b.type === "table") return <ReaderTable key={i} className={at(i)} block={b} spans={marks.get(i)} mark={changeMark(i)} render={(text, spans) => rendered({ ...b, text }, spans)} />;
          const text = (
            <>
              {changeMark(i)}
              {rendered(b, marks.get(i))}
            </>
          );
          if (b.type === "figure") {
            return (
              <figure key={i} className={at(i)}>
                {changeMark(i)}
                {b.image !== undefined && <img src={api.snapshotImageUrl(source.id, b.image, snapshot.retrievedAt)} alt={b.text || "Figure"} loading="lazy" />}
                {b.text && <figcaption className="muted">{b.text}</figcaption>}
              </figure>
            );
          }
          if (b.type === "heading") return <h2 key={i} className={at(i)}>{text}</h2>;
          if (b.type === "quote") return <blockquote key={i} className={at(i)}>{text}</blockquote>;
          if (b.type === "code") return <pre key={i} className={at(i)}>{changeMark(i)}{rendered(b, marks.get(i), false)}</pre>;
          if (b.type === "item") return <p key={i} className={`reader-item ${at(i) ?? ""}`}>{text}</p>;
          return <p key={i} className={at(i)}>{text}</p>;
        })}
      </div>
      {/* While a note is being written, a new selection doesn't offer to replace it. */}
      {pick && notebookId && !noting && !fixing && (
        <div className="ask-selection" style={{ left: Math.max(8, Math.min(pick.x - (onAsk ? 190 : 70), window.innerWidth - (onAsk ? 400 : 160))), top: pick.y }} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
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
          {fixOffer && pick.blocks && (
            <button
              type="button"
              className="btn small secondary"
              onClick={() => {
                setFixing({ range: pick.blocks!, quote: pick.text, x: pick.x, top: pick.top, bottom: pick.bottom });
                setPick(null);
              }}
            >
              Fix the text
              {fixOffer.estimate && <span className="ask-cost" title={modelsText(fixOffer.estimate)}>{costText(fixOffer.estimate)}</span>}
            </button>
          )}
          <button
            type="button"
            className={`btn small ${onAsk ? "secondary" : ""}`}
            onClick={() => {
              // Where in the copy it is, worked out now (the selection is still there).
              const sel = window.getSelection();
              const anchor = body.current && sel && sel.rangeCount > 0 && body.current.contains(sel.anchorNode) && body.current.contains(sel.focusNode) ? anchorOf(body.current, sel.getRangeAt(0)) : null;
              setNoting({ text: pick.text, x: pick.x, top: pick.top, bottom: pick.bottom, anchor });
              setPick(null);
            }}
          >
            Add note
          </button>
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
          origin={{ kind: "resource", label: data.source.title.slice(0, 200), resourceId: data.source.id, ...(noting.anchor ? { anchor: noting.anchor } : {}) }}
          onSaved={noted}
          onCancel={() => setNoting(null)}
        />
      )}
      {fixing && fixOffer && data && (
        <FixText
          key={`${fixing.range.from}-${fixing.range.to}`}
          sourceId={data.source.id}
          range={fixing.range}
          quote={fixing.quote}
          at={fixing}
          cost={fixOffer.estimate ? costText(fixOffer.estimate) : null}
          costTitle={fixOffer.estimate ? modelsText(fixOffer.estimate) : ""}
          onMade={changed}
          onCancel={() => setFixing(null)}
        />
      )}
      {said && (
        <div className="toast note-added" role="status">
          {said.ok ? <span className="toast-text"><strong>{said.text}</strong></span> : <span className="error-text">{said.text}</span>}
          {said.undo && changes.length > 0 && <button type="button" className="btn ghost small" disabled={undoing} onClick={() => void undo()}>Undo</button>}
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
