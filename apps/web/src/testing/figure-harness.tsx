import { createRoot } from "react-dom/client";
import "../styles.css";
import { MathText } from "../MathText.tsx";

/**
 * A page for the figures' browser test (FE4, `FigureView.browser.test.ts`): a stepped figure, a 3D one, a block
 * that is SVG text, one moved by physics and one that moves over time, in a text as a lesson shows it. Not part of
 * the app's build.
 */
const STEPPED = { type: "architecture", title: "A request", nodes: [{ id: "web", label: "Web" }, { id: "api", label: "API" }, { id: "db", label: "Database" }], edges: [{ from: "web", to: "api" }, { from: "api", to: "db" }], steps: [{ caption: "The page asks", show: ["web"] }, { caption: "The API answers", show: ["api", "web>api"] }, { caption: "It is stored", show: ["db", "api>db"] }] };
const SOLID = { type: "solid", title: "A cylinder", solids: [{ id: "c", cylinder: [2, 5], material: "blue", label: "Cylinder" }] };
const MOVING = { type: "illustration", title: "A pendulum", parts: [{ id: "pivot", ellipse: [50, 10, 1.5], material: "dark" }, { id: "bob", capsule: [50, 10, 50, 60], width: 1.2, material: "steel" }, { id: "weight", ellipse: [50, 60, 6], material: "metal", fuse: "bob", label: "Bob" }], motion: { period: 2, parts: { bob: { turn: "25*cos(2*pi*t)", about: "pivot" } }, phases: [{ to: 0.5, caption: "It swings right" }, { to: 1, caption: "It swings back" }] } };
const FALLING = { type: "illustration", title: "A ball dropped", parts: [{ id: "floor", rect: [0, 88, 100, 6], material: "wood" }, { id: "ball", ellipse: [50, 20, 5], material: "red", label: "Ball" }], motion: { period: 1.5, parts: { floor: { fixed: true, bounce: 0 }, ball: { mass: 0.5, bounce: 0 } } } };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" onload="window.__figureScript = 1"><script>window.__figureScript = 2</script></svg>';
const fenced = (body: string) => "```figure\n" + body + "\n```";
const text = ["Steps:", fenced(JSON.stringify(STEPPED)), "A solid:", fenced(JSON.stringify(SOLID)), "SVG text:", fenced(SVG), "Falling:", fenced(JSON.stringify(FALLING)), "Moving:", fenced(JSON.stringify(MOVING))].join("\n\n");

createRoot(document.getElementById("root")!).render(
  <main style={{ maxWidth: 760, margin: "0 auto" }}>
    <MathText text={text} />
  </main>,
);
