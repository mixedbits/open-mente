import { pluginName, readWidget, widgetNote, type Widget, type WidgetView } from "@openmente/plugin-sdk";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { askWidget, getWidget, keepWidget, recordWidget, runWidgetPython, widgetRecords } from "./api.ts";

/**
 * A plugin's figure in a text. When its plugin is off, gone or can't draw it, what stands here is the picture kept of
 * it, or a card with its title, and a line that names the plugin: never the block's own text, and never an error.
 */
export function PluginWidget({ block, widget }: { block: string; widget: Widget }) {
  const [view, setView] = useState<WidgetView | null | "loading">("loading");
  useEffect(() => {
    let gone = false;
    setView("loading");
    getWidget(block).then((found) => !gone && setView(found), () => !gone && setView(null));
    return () => {
      gone = true;
    };
  }, [block]);
  // Not known yet, or there is nobody to ask (the phone): what the text itself says of the figure.
  const shown: WidgetView = view === "loading" || view === null ? { state: "on", plugin: widget.plugin, name: pluginName(widget.plugin), title: widget.title, svg: null, words: "", frame: false } : view;
  return <WidgetFigure key={block} view={shown} block={block} waiting={view === "loading"} />;
}

/** The least and the most a frame is high: one that says it is a mile long doesn't push the lesson away. */
const HEIGHT = { least: 40, most: 1600 };

/** The longest answer a figure may give, in characters. */
const MOST_GIVEN = 2000;

/** What a frame said, if it is something a frame may say: how high it is, that it couldn't draw, or what it asks or keeps. */
export function readFrameMessage(data: unknown): { height: number } | { ask: number; data: unknown; extended?: true } | { python: number; code: string } | { keep: unknown; words: string } | { tell: unknown } | { large: boolean } | { give: string } | { records: number } | { record: string; data: unknown } | "failed" | null {
  const { om, type, height, id, key, data: asked, state, words, text, on, code } = (data ?? {}) as Record<string, unknown>;
  if (om !== "widget") return null;
  if (type === "failed") return "failed";
  if (type === "ask" && typeof id === "number") return { ask: id, data: asked ?? null, ...((data as Record<string, unknown>).extended === true ? { extended: true as const } : {}) };
  if (type === "python" && typeof id === "number" && typeof code === "string") return { python: id, code };
  if (type === "records" && typeof id === "number") return { records: id };
  if (type === "record" && typeof key === "string") return { record: key, data: asked ?? null };
  if (type === "give" && typeof text === "string" && text.length <= MOST_GIVEN) return { give: text };
  if (type === "large") return { large: on === true };
  if (type === "tell") return { tell: asked ?? null };
  if (type === "keep" && typeof words === "string") return { keep: state ?? null, words };
  if (type !== "size" || typeof height !== "number" || !Number.isFinite(height)) return null;
  return { height: Math.min(HEIGHT.most, Math.max(HEIGHT.least, Math.ceil(height))) };
}

/** Whether the text a figure stands in is a question that counts: its frame is told, and gives nothing of the answer away. */
export const InGradedQuestion = createContext(false);

/** Set round a question a plugin set itself (CH3b): its figure is where it is answered. */
export interface FigureAnswer {
  /** The answer as it stands now; empty when there is none. */
  given: string;
  /** It can still be given, or changed. */
  isOpen: boolean;
  onGive: (answer: string) => void;
}
export const AnswerOnFigure = createContext<FigureAnswer | null>(null);

const TUTOR = "openmente-tutor";
/** Tells a figure that is open beside the tutor that the learner asked something, and that it was answered. */
export function tellTutored(block: string | undefined, what: "asked" | "answered"): void {
  if (block !== undefined) window.dispatchEvent(new CustomEvent(TUTOR, { detail: { block, what } }));
}
/** Whether a figure was opened by itself, from its goal's page: that is the one the tutor beside it is asked about. */
export const IsStarted = createContext(false);

/** The frames on the page, by their plugin: what one tells, the others of the same plugin hear, and nobody else. */
const frames = new Map<Window, string>();
/** The plugins with a figure opened by itself on the page: one of theirs in a reply may show itself there instead. */
const startedOnes = new Map<Window, string>();

/**
 * The plugin's own page for a figure, sealed: it is handed the figure's text and how it was left, and says how high it is.
 * What it asks goes to its own plugin alone, by way of the app, which may refuse.
 */
function PluginFrame({ block, view, height, onHeight, onKept, onStuck }: { block: string; view: WidgetView; height: number | null; onHeight: (height: number | null) => void; onKept: (wasKept: boolean) => void; onStuck: (isStuck: boolean) => void }) {
  const graded = useContext(InGradedQuestion);
  const started = useContext(IsStarted);
  const answer = useContext(AnswerOnFigure);
  /** The answer the figure shows: the one it gave last, or was handed. */
  const shownAnswer = useRef(answer?.given ?? "");
  const give = useRef(answer);
  give.current = answer;
  const frame = useRef<HTMLIFrameElement>(null);
  /** What the frame stands in: shown over the page when the figure asks for room. The frame stays where it is in the document, or it would start anew. */
  const holder = useRef<HTMLDivElement>(null);
  const isLarge = useRef(false);
  // A page that says nothing after it has loaded isn't the plugin's: its files changed under the app, or are gone.
  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** What waits to be kept: the last there is of each thing, tried again until it is, so that a slip loses nothing. */
  const waiting = useRef(new Map<string, () => Promise<unknown>>());
  const keeping = useRef<Promise<unknown>>(Promise.resolve());
  const keepAll = useCallback((tries = 30): Promise<unknown> => (keeping.current = keeping.current.then(async () => {
    for (const [what, keep] of [...waiting.current]) {
      const wasKept = await keep().then(() => true, () => false);
      if (wasKept && waiting.current.get(what) === keep) waiting.current.delete(what);
    }
    onKept(waiting.current.size === 0);
    if (waiting.current.size > 0 && tries > 0) setTimeout(() => void keepAll(tries - 1), 4000);
  })), [onKept]);
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== "null") return;
      const said = readFrameMessage(event.data);
      if (said === null) return;
      if (said === "failed") {
        // It is there, and says that it can't draw this: nothing a new start would mend.
        clearTimeout(quiet.current);
        onHeight(null);
      }
      else if ("height" in said) {
        // Its place on the page is kept while it is large.
        if (!isLarge.current) onHeight(said.height);
      }
      // An older browser has no popover: the figure makes do with its own room.
      else if ("large" in said) isLarge.current = holder.current?.togglePopover?.(said.large) ?? false;
      // In the order they come, so that what is kept is how it was left last.
      else if ("keep" in said || "record" in said) {
        waiting.current.set("keep" in said ? "" : said.record, () => ("keep" in said ? keepWidget(block, said.keep, said.words) : recordWidget(block, said.record, said.data)));
        void keepAll();
      }
      else if ("give" in said) {
        if (!give.current?.isOpen) return;
        shownAnswer.current = said.give;
        give.current.onGive(said.give);
      } else if ("tell" in said) {
        for (const [other, plugin] of frames) if (plugin === view.plugin && other !== event.source) other.postMessage({ om: "widget", type: "told", data: said.tell }, "*");
      } else {
        if ("ask" in said && said.extended && (!started || graded || !navigator.userActivation?.isActive)) {
          frame.current?.contentWindow?.postMessage({ om: "widget", type: "answer", id: said.ask, error: "Start analysis from the open plugin." }, "*");
          return;
        }
        const [id, answered] = "ask" in said ? [said.ask, askWidget(block, said.data, said.extended)] : "python" in said ? [said.python, runWidgetPython(block, said.code)] : [said.records, keeping.current.then(() => widgetRecords(block))];
        const answer = (more: object) => frame.current?.contentWindow?.postMessage({ om: "widget", type: "answer", id, ...more }, "*");
        answered.then((found) => answer({ answer: found }), (error: Error) => answer({ error: error.message }));
      }
    };
    const own = frame.current?.contentWindow;
    if (own) frames.set(own, view.plugin);
    if (own && started) startedOnes.set(own, view.plugin);
    const helped = (event: Event) => {
      const { block: about, what } = (event as CustomEvent<{ block: string; what: string }>).detail;
      if (started && about === block) frame.current?.contentWindow?.postMessage({ om: "widget", type: "tutor", what }, "*");
    };
    window.addEventListener("message", hear);
    window.addEventListener(TUTOR, helped);
    return () => {
      window.removeEventListener(TUTOR, helped);
      if (own) startedOnes.delete(own);
      if (own && frames.delete(own)) for (const [other, plugin] of frames) if (plugin === view.plugin) other.postMessage({ om: "widget", type: "told", data: null }, "*");
      window.removeEventListener("message", hear);
    };
  }, [block, view.plugin, started, graded, onHeight, keepAll]);
  useEffect(() => () => clearTimeout(quiet.current), []);
  useEffect(() => {
    if (height === null) return;
    clearTimeout(quiet.current);
    onStuck(false);
  }, [height, onStuck]);
  const loaded = () => {
    show();
    clearTimeout(quiet.current);
    quiet.current = setTimeout(() => onStuck(true), 4000);
  };
  const [given, isOpen] = [answer?.given, answer?.isOpen];
  const shownOpen = useRef(isOpen);
  useEffect(() => {
    // Told only what it doesn't know: it was closed, or another answer was put back than the one it gave.
    if (height === null || given === undefined || (given === shownAnswer.current && isOpen === shownOpen.current)) return;
    shownAnswer.current = given;
    shownOpen.current = isOpen;
    show();
  }, [given, isOpen, height === null]);
  const show = () => frame.current?.contentWindow?.postMessage({
    om: "widget", type: "show", kind: readWidget(block)?.kind, block, dark: matchMedia("(prefers-color-scheme: dark)").matches, kept: view.kept, graded, started, answer: answer && { given: answer.given || null, isOpen: answer.isOpen },
  }, "*");
  return (
    <div style={{ height: height ?? 0 }}>
    <div
      ref={holder}
      className="plugin-frame"
      popover="auto"
      onToggle={(event) => {
        if (event.newState !== "closed") return;
        isLarge.current = false;
        frame.current?.contentWindow?.postMessage({ om: "widget", type: "small" }, "*");
      }}
    >
    <iframe
      ref={frame}
      src={`/interactive/plugin/${view.plugin}`}
      title={view.title || view.words || view.name}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      loading="lazy"
      onLoad={loaded}
      // Until it has drawn, the picture is what is there: nothing to see here, or to reach by keyboard.
      style={{ height: height ?? 0 }}
      inert={height === null}
    />
    </div>
    </div>
  );
}

/** How long a figure has to draw itself before its picture stands in, where the picture would only flash, in milliseconds. */
const FIRST = 1500;

export function WidgetFigure({ view, block, waiting = false }: { view: WidgetView; block?: string; waiting?: boolean }) {
  // A picture the browser can't read is no picture: the card stands in for it.
  const [broken, setBroken] = useState<string | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [isKept, setIsKept] = useState(true);
  const [isStuck, setIsStuck] = useState(false);
  const { words, title, name } = view;
  const framed = view.frame && block !== undefined;
  const isStarted = useContext(IsStarted);
  const [isNew, setIsNew] = useState(true);
  useEffect(() => {
    if (!framed) return;
    const timer = setTimeout(() => setIsNew(false), FIRST);
    return () => clearTimeout(timer);
  }, [framed]);
  const drawn = framed && height !== null;
  // Beside one opened by itself, the picture isn't put there first: what is drawn may be words about that one, and it would only flash.
  const isAwaited = (waiting || framed) && isNew && !drawn && !isStarted && [...startedOnes.values()].includes(view.plugin);
  const svg = view.svg === broken || isAwaited ? null : view.svg;
  const note = widgetNote({ ...view, svg });
  return (
    <figure className="plugin-widget" aria-busy={waiting}>
      {/* As an image, nothing in the picture runs and nothing outside it is fetched. */}
      {framed && <PluginFrame block={block} view={view} height={height} onHeight={setHeight} onKept={setIsKept} onStuck={setIsStuck} />}
      {isStuck && !drawn && <p className="error-text" role="alert">This is only a picture: the {name} plugin was changed while the app was open, or couldn't start. Quit OpenMente and open it again. What you did here is kept.</p>}
      {!isKept && <p className="error-text" role="alert">What you do here can't be saved just now. It is tried again every few seconds: leave this page open.</p>}
      {svg && !drawn && <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={words} onError={() => setBroken(svg)} />}
      {!svg && !drawn && !isAwaited && <p className="plugin-widget-title">{title || `A figure made with the ${name} plugin`}</p>}
      {(note || (svg && title && !drawn)) && (
        <figcaption>
          {svg && title && !drawn && <span>{title}</span>}
          {note && <span className="hint">{note}</span>}
        </figcaption>
      )}
      {!svg && !note && !waiting && !isAwaited && <figcaption><span className="hint">An interactive figure, made with the {name} plugin.</span></figcaption>}
    </figure>
  );
}
