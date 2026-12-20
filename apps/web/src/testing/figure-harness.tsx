import { createRoot } from "react-dom/client";
import "../styles.css";
import { MathText } from "../MathText.tsx";

/**
 * A page for the figures' browser test (FE4, `FigureView.browser.test.ts`): a stepped figure, a 3D one and a block
 * that is SVG text, in a text as a lesson shows it. Not part of the app's build.
 */
const STEPPED = { type: "architecture", title: "A request", nodes: [{ id: "web", label: "Web" }, { id: "api", label: "API" }, { id: "db", label: "Database" }], edges: [{ from: "web", to: "api" }, { from: "api", to: "db" }], steps: [{ caption: "The page asks", show: ["web"] }, { caption: "The API answers", show: ["api", "web>api"] }, { caption: "It is stored", show: ["db", "api>db"] }] };
const SOLID = { type: "solid", title: "A cylinder", solids: [{ id: "c", cylinder: [2, 5], material: "blue", label: "Cylinder" }] };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" onload="window.__figureScript = 1"><script>window.__figureScript = 2</script></svg>';
const fenced = (body: string) => "```figure\n" + body + "\n```";
const text = ["Steps:", fenced(JSON.stringify(STEPPED)), "A solid:", fenced(JSON.stringify(SOLID)), "SVG text:", fenced(SVG)].join("\n\n");

createRoot(document.getElementById("root")!).render(
  <main style={{ maxWidth: 760, margin: "0 auto" }}>
    <MathText text={text} />
  </main>,
);
