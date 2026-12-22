import { pluginName, widgetNote, type Widget, type WidgetView } from "@openmente/plugin-sdk";
import { useEffect, useState } from "react";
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
  const shown: WidgetView = view === "loading" || view === null ? { state: "on", plugin: widget.plugin, name: pluginName(widget.plugin), title: widget.title, svg: null, words: "" } : view;
  return <WidgetFigure view={shown} waiting={view === "loading"} />;
}

export function WidgetFigure({ view, waiting = false }: { view: WidgetView; waiting?: boolean }) {
  const { svg, words, title, name } = view;
  const note = widgetNote(view);
  return (
    <figure className="plugin-widget" aria-busy={waiting}>
      {/* As an image, nothing in the picture runs and nothing outside it is fetched. */}
      {svg && <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={words} />}
      {!svg && <p className="plugin-widget-title">{title || `A figure made with the ${name} plugin`}</p>}
      {(note || (svg && title)) && (
        <figcaption>
          {svg && title && <span>{title}</span>}
          {note && <span className="hint">{note}</span>}
        </figcaption>
      )}
      {!svg && !note && !waiting && <figcaption><span className="hint">An interactive figure, made with the {name} plugin.</span></figcaption>}
    </figure>
  );
}
