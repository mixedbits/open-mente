import { createRoot } from "react-dom/client";
import { WidgetFigure } from "../PluginWidget.tsx";
import "../styles.css";

/** A plugin's figure between two paragraphs, for the browser test: its page is what the test serves. */
createRoot(document.getElementById("root")!).render(
  <main style={{ padding: 40 }}>
    <p>Before</p>
    <WidgetFigure view={{ state: "on", plugin: "scales", name: "Scales", title: "A scale", svg: null, words: "A scale", frame: true }} block={"kind: scales.scale\ntitle: A scale"} />
    <p id="after">After</p>
  </main>,
);
