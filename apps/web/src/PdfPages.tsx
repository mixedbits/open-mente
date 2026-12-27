import { useEffect, useRef, useState } from "react";
import type { Bookmark } from "./api.ts";
import { BookmarkButtons } from "./ReadingBookmark.tsx";
import type { WindowPlace } from "./originalPage.ts";

/** A text's letters and digits alone, lower case: how a quote is looked for on a page whatever its spacing and hyphens. */
export const lettersOf = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The first page whose text holds the start of `quote` (its first 60 letters, else as many as it has), or null. */
export function pageOf(pages: readonly string[], quote: string): number | null {
  const probe = lettersOf(quote).slice(0, 60);
  if (probe.length < 12) return null;
  const at = pages.findIndex((p) => lettersOf(p).includes(probe));
  return at >= 0 ? at + 1 : null;
}

/** Locate a text bookmark by the words around its selection when it appears on several pages. */
export function pageOfBookmark(pages: readonly string[], mark: Bookmark): number | null {
  const words = lettersOf(mark.words);
  if (words.length < 3) return null;
  let best: { page: number; score: number } | null = null;
  const parts = pages.map(lettersOf);
  const text = parts.join("");
  let page = 0, end = parts[0]?.length ?? 0;
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
    while (at >= end && page < parts.length - 1) end += parts[++page]!.length;
    let left = 0, right = 0;
    while (left < mark.before.length && text[at - left - 1] === mark.before[mark.before.length - left - 1]) left++;
    while (right < mark.after.length && text[at + words.length + right] === mark.after[right]) right++;
    const score = left + right;
    if (!best || score > best.score) best = { page: page + 1, score };
  }
  return best?.page ?? pageOf(pages, mark.words);
}

/** The first page of "pages 12–30" or "page 7", as a row's "where to look" says it; null for anything else. */
export function firstPageOf(locator: string | null): number | null {
  const m = locator ? /^\s*(?:pp?\.?|pages?)\s*(\d{1,5})\b/i.exec(locator) : null;
  return m ? Number(m[1]) : null;
}

type Doc = { numPages: number; getPage: (n: number) => Promise<PdfPage> };
type PdfPage = {
  getViewport: (o: { scale: number }) => { width: number; height: number; scale: number };
  render: (o: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: unknown; transform?: number[] }) => { promise: Promise<void> };
  getTextContent: () => Promise<{ items: ({ str: string; hasEOL?: boolean } | object)[] }>;
  streamTextContent: () => ReadableStream;
};

/**
 * A course PDF shown as its pages (GU1a, D169): each drawn by pdf.js as it comes near the view, with its text laid over
 * it to select, as a research space's original is. A selection is said with where it is on screen, as the original's
 * frame says it; the page at the top of the view is said as the learner scrolls.
 */
export function PdfPages({ src, title, startPage, find, onSelect, onPage, onShowText, bookmark }: {
  src: string;
  title: string;
  /** The page to open at (the row's pages). */
  startPage: number | null;
  /** Words to go to (a quote of the tutor's, a note's): their page is brought into view; `seq` goes there again. */
  find: { text: string; /** Looked for when `text` is on no page. */ or?: string | undefined; seq: number } | null;
  onSelect: (selection: { text: string; place: WindowPlace } | null) => void;
  /** The page at the top of the view, as it changes. */
  onPage: (page: number | null) => void;
  /** The PDF can't be shown: its text instead. */
  /** Its text instead (none for a scan). */
  onShowText?: () => void;
  bookmark?: { mark: Bookmark | null; save: (page: number) => Promise<void>; clear: () => Promise<void> };
}) {
  const box = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<{ pdf: Doc; pdfjs: { TextLayer: new (o: { textContentSource: ReadableStream; container: HTMLElement; viewport: unknown }) => { render: () => Promise<void> } } } | null>(null);
  /** Each page's size at scale 1, to lay the pages out before they are drawn. */
  const [sizes, setSizes] = useState<{ width: number; height: number }[]>([]);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  /** Each page's text, read once a quote is looked for. */
  const texts = useRef<Promise<string[]> | null>(null);
  const [found, setFound] = useState<number | null>(null);
  const opened = useRef(false);
  const selecting = useRef(false);
  const [openingBookmark] = useState(() => find ? null : bookmark?.mark ?? null);
  const [problem, setProblem] = useState("");
  // An explicit passage cancels a slower bookmark lookup.
  const bookmarkLookup = useRef(0);
  useEffect(() => { bookmarkLookup.current++; }, [find?.seq, find?.text]);
  useEffect(() => () => { bookmarkLookup.current++; }, []);

  useEffect(() => {
    let live = true;
    let task: { promise: Promise<unknown>; destroy: () => Promise<void> } | null = null;
    void (async () => {
      try {
        const [pdfjs, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const res = await fetch(src, { credentials: "same-origin" });
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.arrayBuffer();
        if (!live) return;
        task = pdfjs.getDocument({ data });
        const pdf = (await task.promise) as Doc;
        const out: { width: number; height: number }[] = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const v = (await pdf.getPage(n)).getViewport({ scale: 1 });
          out.push({ width: v.width, height: v.height });
        }
        if (!live) return;
        setSizes(out);
        setDoc({ pdf, pdfjs: pdfjs as unknown as NonNullable<typeof doc>["pdfjs"] });
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
      void task?.destroy().catch(() => {});
    };
  }, [src]);

  // The pages are as wide as the column.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // (Hidden, it has no width: the pages keep theirs, and their place.)
    const measure = () => el.clientWidth && setWidth(Math.floor(el.clientWidth));
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [failed]);

  // A page is drawn as it comes near the view, again when the width changes, and let go when it is far from it:
  // a browser gives a page only so much canvas (a long textbook's every page drawn would leave the later ones blank).
  useEffect(() => {
    const el = box.current;
    if (!doc || !el || !width) return;
    /** Each page drawn, or being drawn, with the drawing it is: one let go meanwhile isn't finished. */
    const drawn = new Map<number, object>();
    const free = (holder: HTMLElement) => {
      if (!drawn.delete(Number(holder.dataset.page))) return;
      const canvas = holder.querySelector("canvas");
      if (canvas) canvas.width = canvas.height = 0;
      holder.replaceChildren();
    };
    const draw = async (holder: HTMLElement) => {
      const n = Number(holder.dataset.page);
      if (drawn.has(n)) return;
      const mine = {};
      drawn.set(n, mine);
      const page = await doc.pdf.getPage(n);
      if (drawn.get(n) !== mine) return;
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const ratio = window.devicePixelRatio || 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const layer = document.createElement("div");
      layer.className = "textLayer";
      layer.style.setProperty("--total-scale-factor", String(viewport.scale));
      holder.replaceChildren(canvas, layer);
      const ctx = canvas.getContext("2d");
      if (!ctx) return void drawn.delete(n);
      await page.render({ canvas, canvasContext: ctx, viewport, ...(ratio !== 1 ? { transform: [ratio, 0, 0, ratio, 0, 0] } : {}) }).promise.catch(() => {});
      await new doc.pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport }).render().catch(() => {});
    };
    const page = (e: IntersectionObserverEntry) => e.target as HTMLElement;
    const near = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && void draw(page(e)).catch(() => drawn.delete(Number(page(e).dataset.page)))), { rootMargin: "1200px 0px" });
    const far = new IntersectionObserver((entries) => entries.forEach((e) => !e.isIntersecting && free(page(e))), { rootMargin: "4000px 0px" });
    el.querySelectorAll<HTMLElement>(".pdf-page").forEach((p) => {
      near.observe(p);
      far.observe(p);
    });
    return () => {
      near.disconnect();
      far.disconnect();
    };
  }, [doc, width]);

  const pageEl = (n: number) => box.current?.querySelector<HTMLElement>(`.pdf-page[data-page="${n}"]`) ?? null;

  function readTexts(pdf: Doc) {
    return texts.current ??= (async () => {
      const out: string[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const content = await (await pdf.getPage(n)).getTextContent();
        out.push(content.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join(""));
      }
      return out;
    })().catch((error) => {
      texts.current = null;
      throw error;
    });
  }

  async function goToBookmark(mark: Bookmark) {
    if (!doc) return;
    const request = ++bookmarkLookup.current;
    setProblem("");
    try {
      const page = mark.page ?? pageOfBookmark(await readTexts(doc.pdf), mark);
      if (request !== bookmarkLookup.current) return;
      const el = page === null ? null : pageEl(page);
      if (el) {
        el.scrollIntoView({ block: "start" });
        setFound(page);
      } else {
        setProblem("The bookmark couldn't be found in these PDF pages.");
      }
    } catch {
      if (request === bookmarkLookup.current) setProblem("The PDF text couldn't be read to find the bookmark.");
    }
  }

  async function bookmarkHere() {
    let page: number | null = null;
    let height = 0;
    for (const el of box.current?.querySelectorAll<HTMLElement>(".pdf-page") ?? []) {
      const { top, bottom } = el.getBoundingClientRect();
      const visible = Math.min(window.innerHeight, bottom) - Math.max(0, top);
      if (visible > height) {
        page = Number(el.dataset.page);
        height = visible;
      }
    }
    if (page === null) throw new Error("Bring a PDF page into view first.");
    bookmarkLookup.current++;
    await bookmark?.save(page);
    setProblem("");
  }

  async function clearBookmark() {
    bookmarkLookup.current++;
    setProblem("");
    await bookmark?.clear();
  }

  // Open at a bookmark, then at the lesson's locator when there is no bookmark.
  useEffect(() => {
    if (opened.current || !doc || !sizes.length || !width || find) return;
    opened.current = true;
    if (openingBookmark) void goToBookmark(openingBookmark);
    else if (startPage && startPage > 1 && startPage <= sizes.length) pageEl(startPage)?.scrollIntoView({ block: "start" });
  }, [doc, sizes, width, find?.seq, find?.text]);

  // A quote: its page brought into view and pointed out for a moment, once each time it is asked (not again when the
  // column's width changes).
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!doc || !find || !width) return;
    const asked = `${find.seq}:${find.text}`;
    if (handled.current === asked) return;
    let live = true;
    void readTexts(doc.pdf).then(
      (pages) => {
        if (!live) return;
        handled.current = asked;
        const n = pageOf(pages, find.text) ?? (find.or ? pageOf(pages, find.or) : null);
        if (!n) return;
        opened.current = true;
        pageEl(n)?.scrollIntoView({ block: "start", behavior: "smooth" });
        setFound(n);
      },
      // A page that couldn't be read: the text is read again the next time.
      () => {
        texts.current = null;
      },
    );
    return () => {
      live = false;
    };
  }, [doc, find?.seq, find?.text, width]);
  useEffect(() => {
    if (found === null) return;
    const t = setTimeout(() => setFound(null), 2500);
    return () => clearTimeout(t);
  }, [found]);

  // The page at the top of the view: the first whose bottom is below the top quarter of the window.
  const pageTo = useRef(onPage);
  pageTo.current = onPage;
  useEffect(() => {
    if (!sizes.length || !width) return;
    let frame = 0;
    const report = () => {
      frame = 0;
      const pages = Array.from(box.current?.querySelectorAll<HTMLElement>(".pdf-page") ?? []);
      const at = pages.find((p) => p.getBoundingClientRect().bottom > window.innerHeight / 4);
      pageTo.current(at ? Number(at.dataset.page) : null);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(report);
    };
    report();
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      cancelAnimationFrame(frame);
    };
  }, [sizes, width]);

  // Words selected on a page: said with where they are, as the original's frame says them.
  const selectTo = useRef(onSelect);
  selectTo.current = onSelect;
  useEffect(() => {
    const onChange = () => {
      const sel = window.getSelection();
      const el = box.current;
      const range = el && sel && sel.rangeCount > 0 && !sel.isCollapsed ? sel.getRangeAt(0).cloneRange() : null;
      // The part on the pages: a triple click on a last line ends just past them.
      if (range && el && (el.contains(range.startContainer) || el.contains(range.endContainer))) {
        if (!el.contains(range.startContainer)) range.setStart(el, 0);
        if (!el.contains(range.endContainer)) range.setEnd(el, el.childNodes.length);
      }
      const text = range && el && el.contains(range.startContainer) && el.contains(range.endContainer) ? range.toString().trim() : "";
      if (!text) {
        if (selecting.current) selectTo.current(null);
        selecting.current = false;
        return;
      }
      const r = range!.getBoundingClientRect();
      selecting.current = true;
      selectTo.current({ text, place: { x: r.left + r.width / 2, top: Math.max(0, r.top), bottom: Math.min(window.innerHeight, r.bottom) } });
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, []);

  if (failed) {
    return (
      <div className="panel pdf-pages-failed">
        <p className="muted">The PDF couldn't be shown here.</p>
        {onShowText && <button type="button" className="btn secondary small" onClick={onShowText}>Show its text</button>}
      </div>
    );
  }
  return (
    <>
      <div className="pdf-pages" ref={box} aria-label={`${title}, as its pages`}>
        {!sizes.length && <p className="muted thinking">Opening the PDF…</p>}
        {width > 0 &&
          sizes.map((s, i) => (
            <div key={i} className={`pdf-page ${found === i + 1 ? "found" : ""}`} data-page={i + 1} style={{ width, height: Math.round((s.height / s.width) * width) }} aria-label={`Page ${i + 1}`} />
          ))}
      </div>
      {bookmark && (
        <BookmarkButtons
          problem={problem}
          goReady={!!sizes.length && width > 0}
          onSave={bookmarkHere}
          {...(bookmark.mark ? { onGo: () => void goToBookmark(bookmark.mark!), onClear: clearBookmark } : {})}
        />
      )}
    </>
  );
}

/** Words that ask about what a page shows rather than says: its figures, tables and drawings (GU3b). */
const ABOUT_THE_PICTURE = /\b(figures?|fig\.|tables?(?! of contents)|diagrams?|graphs?|charts?|images?|drawings?|illustrations?|photos?|this page)\b/i;

/** Whether a question to the tutor should send the page on screen as a picture: always for a scan, else when it asks what the page shows. */
export function sendsPicture(question: string, scan: boolean): boolean {
  return scan || ABOUT_THE_PICTURE.test(question);
}

/** A page drawn on screen, as a JPEG in base64 for the tutor to see (GU3b): at most 1,600 pixels across; null when it isn't drawn. */
export function pagePicture(page: number): string | null {
  const drawn = document.querySelector<HTMLCanvasElement>(`.pdf-page[data-page="${page}"] canvas`);
  if (!drawn || !drawn.width || !drawn.height) return null;
  const scale = Math.min(1, 1600 / drawn.width);
  const out = document.createElement("canvas");
  out.width = Math.round(drawn.width * scale);
  out.height = Math.round(drawn.height * scale);
  const g = out.getContext("2d");
  if (!g) return null;
  // (A page's white is its canvas's: a transparent one would turn black in a JPEG.)
  g.fillStyle = "#fff";
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(drawn, 0, 0, out.width, out.height);
  const url = out.toDataURL("image/jpeg", 0.82);
  return url.startsWith("data:image/jpeg;base64,") ? url.slice("data:image/jpeg;base64,".length) : null;
}
