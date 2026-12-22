import { pluginName, readWidget, widgetNote, type Widget, type WidgetView } from "@openmente/plugin-sdk";
import { useEffect, useRef, useState } from "react";
import { getWidget } from "./api.ts";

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

/** What a frame said, if it is something a frame may say: how high it is, or that it couldn't draw. */
export function readFrameMessage(data: unknown): { height: number } | "failed" | null {
  const { om, type, height } = (data ?? {}) as Record<string, unknown>;
  if (om !== "widget") return null;
  if (type === "failed") return "failed";
  if (type !== "size" || typeof height !== "number" || !Number.isFinite(height)) return null;
  return { height: Math.min(HEIGHT.most, Math.max(HEIGHT.least, Math.ceil(height))) };
}

/** The plugin's own page for a figure, sealed: it is handed the figure's text and says how high it is, and nothing else. */
function PluginFrame({ block, view, height, onHeight }: { block: string; view: WidgetView; height: number | null; onHeight: (height: number | null) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== "null") return;
      const said = readFrameMessage(event.data);
      if (said) onHeight(said === "failed" ? null : said.height);
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [onHeight]);
  const show = () => frame.current?.contentWindow?.postMessage({
    om: "widget", type: "show", kind: readWidget(block)?.kind, block, dark: matchMedia("(prefers-color-scheme: dark)").matches,
  }, "*");
  return (
    <iframe
      ref={frame}
      src={`/interactive/plugin/${view.plugin}`}
      title={view.title || view.words || view.name}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      loading="lazy"
      onLoad={show}
      // Until it has drawn, the picture is what is there: nothing to see here, or to reach by keyboard.
      style={{ height: height ?? 0 }}
      inert={height === null}
    />
  );
}

export function WidgetFigure({ view, block, waiting = false }: { view: WidgetView; block?: string; waiting?: boolean }) {
  // A picture the browser can't read is no picture: the card stands in for it.
  const [broken, setBroken] = useState<string | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const { words, title, name } = view;
  const framed = view.frame && block !== undefined;
  const drawn = framed && height !== null;
  const svg = view.svg === broken ? null : view.svg;
  const note = widgetNote({ ...view, svg });
  return (
    <figure className="plugin-widget" aria-busy={waiting}>
      {/* As an image, nothing in the picture runs and nothing outside it is fetched. */}
      {framed && <PluginFrame block={block} view={view} height={height} onHeight={setHeight} />}
      {svg && !drawn && <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={words} onError={() => setBroken(svg)} />}
      {!svg && !drawn && <p className="plugin-widget-title">{title || `A figure made with the ${name} plugin`}</p>}
      {(note || (svg && title && !drawn)) && (
        <figcaption>
          {svg && title && !drawn && <span>{title}</span>}
          {note && <span className="hint">{note}</span>}
        </figcaption>
      )}
      {!svg && !note && !waiting && <figcaption><span className="hint">An interactive figure, made with the {name} plugin.</span></figcaption>}
    </figure>
  );
}
