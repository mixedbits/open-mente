import { planeWords, readPlane, readPointState, readWidget } from "@openmente/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { PluginWidget } from "./PluginWidget.tsx";

/** An `interactive` block: one of the app's own figures, or a plugin's. */
export function InteractiveBlock({ block }: { block: string }) {
  const widget = useMemo(() => readWidget(block), [block]);
  return widget ? <PluginWidget block={block} widget={widget} /> : <PlaneBlock block={block} />;
}

/** Where a figure should be that can't be read: said in words, since the block's rows are not for reading. */
export function UnreadFigure({ coming = false }: { coming?: boolean }) {
  return <p className="plugin-widget-title">{coming ? "A figure is on its way…" : "A figure here can't be shown."}</p>;
}

/** A fixed renderer in an opaque frame. It receives only the checked description and colour scheme. */
function PlaneBlock({ block }: { block: string }) {
  const plane = useMemo(() => readPlane(block), [block]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [words, setWords] = useState("");
  function show() {
    if (!plane) return;
    frame.current?.contentWindow?.postMessage({
      om: "plane", type: "show", ...plane,
      dark: matchMedia("(prefers-color-scheme: dark)").matches,
    }, "*");
  }
  useEffect(() => {
    if (!plane) return;
    setWords("");
    show();
    const hear = (event: MessageEvent) => {
      if (!plane || event.source !== frame.current?.contentWindow || event.origin !== "null" ||
          event.data?.om !== "plane" || event.data.type !== "state") return;
      const point = readPointState(event.data.point);
      if (point) setWords(planeWords({ ...plane, point }));
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [plane]);
  if (!plane) return <UnreadFigure />;
  return (
    <figure className="interactive-plane">
      <iframe
        ref={frame}
        src="/interactive/plane"
        title={plane.title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        onLoad={show}
      />
      <figcaption>{words || planeWords(plane)}</figcaption>
    </figure>
  );
}
