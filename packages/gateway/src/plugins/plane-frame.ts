import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";

const program = String.raw`
(() => {
  "use strict";
  const svg = document.querySelector("svg");
  const dot = document.querySelector("#point");
  const line = document.querySelector("#line");
  const title = document.querySelector("h1");
  const output = document.querySelector("output");
  const clamp = (value) => Math.max(-10, Math.min(10, Math.round(value * 10) / 10));
  const valid = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= 10 && Math.abs(p.y) <= 10;
  let state, second, dragging = null;
  const draw = () => {
    const { x, y } = state;
    dot.setAttribute("cx", 120 + 10 * x);
    dot.setAttribute("cy", 120 - 10 * y);
    line.setAttribute("visibility", second ? "visible" : "hidden");
    if (second) {
      line.setAttribute("x1", 120 + 10 * x);
      line.setAttribute("y1", 120 - 10 * y);
      line.setAttribute("x2", 120 + 10 * second.x);
      line.setAttribute("y2", 120 - 10 * second.y);
    }
    output.textContent = "Point (" + x + ", " + y + ")";
  };
  const move = (x, y) => {
    state = { x: clamp(x), y: clamp(y) };
    draw();
    parent.postMessage({ om: "plane", type: "state", point: state }, "*");
  };
  window.addEventListener("message", ({ source, data }) => {
    if (source !== parent || data?.om !== "plane" || data.type !== "show" || !valid(data.point)) return;
    title.textContent = typeof data.title === "string" ? data.title.slice(0, 120) : "Points on a plane";
    state = data.point;
    second = valid(data.point2) ? data.point2 : null;
    document.documentElement.dataset.theme = data.dark === true ? "dark" : "light";
    draw();
  });
  svg.addEventListener("keydown", (event) => {
    if (!state) return;
    const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    const [x, y] = offsets[event.key];
    move(state.x + x, state.y + y);
  });
  svg.addEventListener("pointerdown", (event) => {
    if (!state || event.button !== 0 || !event.isPrimary) return;
    dragging = event.pointerId;
    svg.setPointerCapture(dragging);
    svg.focus();
  });
  svg.addEventListener("pointermove", (event) => {
    if (event.pointerId !== dragging) return;
    const inverse = svg.getScreenCTM()?.inverse();
    if (!inverse) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
    move((point.x - 120) / 10, (120 - point.y) / 10);
  });
  svg.addEventListener("lostpointercapture", () => { dragging = null; });
})();
`;

/** Public shell only. The authenticated page gives it the diagram after it has loaded. */
export function sendPlaneFrame(response: ServerResponse): void {
  const nonce = randomBytes(16).toString("base64");
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `default-src 'none'; sandbox allow-scripts; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Points on a plane</title>
<style nonce="${nonce}">
  :root { font: 15px system-ui; color: #152335; background: #f7fafc; }
  :root[data-theme="dark"] { color: #f0f5fc; background: #182537; }
  body { margin: 0; display: grid; place-items: center; gap: 4px; }
  h1 { font-size: 1rem; margin: 6px 0; }
  svg { width: min(100%, 248px); height: auto; outline-offset: -2px; touch-action: none; cursor: crosshair; }
  #grid { color: #90a4b8; opacity: .55; }
  #line { color: #777dde; }
  #point { fill: #008a99; stroke: white; stroke-width: 1.5; }
</style>
<h1></h1>
<svg viewBox="0 0 240 240" tabindex="0" role="group" aria-label="Coordinate plane. Drag or use arrow keys to move the point.">
  <defs><pattern id="cells" x="20" y="20" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" fill="none" stroke="#90a4b8" stroke-width=".6"/></pattern></defs>
  <rect x="20" y="20" width="200" height="200" fill="url(#cells)"/>
  <path d="M20 120H220M120 20V220" stroke="currentColor" fill="none"/>
  <path d="M20 20H220V220H20Z" id="grid" stroke="currentColor" fill="none"/>
  <line id="line" stroke="currentColor" stroke-width="2" visibility="hidden"/>
  <circle id="point" r="5"/>
</svg>
<output aria-live="polite"></output>
<script nonce="${nonce}">${program}</script></html>`);
}
