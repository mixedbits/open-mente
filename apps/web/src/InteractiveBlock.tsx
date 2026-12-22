import { planeWords, readPlane, readPointState } from "@openmente/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";

/** A fixed renderer in an opaque frame. It receives only the checked description and colour scheme. */
export function InteractiveBlock({ block }: { block: string }) {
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
  if (!plane) return <pre><code>{block}</code></pre>;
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
