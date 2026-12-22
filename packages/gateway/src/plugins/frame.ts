import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { PluginHost } from "./host.ts";

/**
 * The page a plugin's figure runs in: the plugin's program in a sealed frame, with no way to the app's page and no
 * network. The page asks for it without the launch's token, as for the app's own plane, so it holds nothing of the
 * learner's: the figure's text is handed over after it has loaded.
 *
 * A plugin's program meets the app only through `openmente.onShow(draw)`. `draw(root, { kind, block, dark })` draws into
 * `root`, whose height the frame then has; when it throws, the picture kept of the figure stays.
 */
const bridge = String.raw`
const openmente = (() => {
  "use strict";
  const root = document.getElementById("figure");
  let draw, shown, drawn = false;
  const say = (type, more) => parent.postMessage({ om: "widget", type, ...more }, "*");
  const size = () => { if (drawn) say("size", { height: Math.ceil(root.getBoundingClientRect().height) }); };
  const run = () => {
    if (!draw || !shown) return;
    try {
      draw(root, shown);
      drawn = true;
      size();
    } catch (error) {
      drawn = false;
      console.error(error);
      say("failed");
    }
  };
  addEventListener("message", ({ source, data }) => {
    if (source !== parent || data?.om !== "widget" || data.type !== "show") return;
    shown = { kind: String(data.kind), block: String(data.block), dark: data.dark === true };
    document.documentElement.style.colorScheme = shown.dark ? "dark" : "light";
    run();
  });
  new ResizeObserver(size).observe(root);
  return Object.freeze({ onShow(given) { draw = given; run(); } });
})();
`;

/** A program as it can stand inside a script element: nothing in it ends the element early. */
function inScript(program: string): string {
  return program.replace(/<(?=\/script|!--)/gi, "\\x3C");
}

export async function sendPluginFrame(host: PluginHost | undefined, id: string, response: ServerResponse): Promise<void> {
  const program = await host?.frameOf(id);
  if (program === undefined) {
    response.writeHead(404).end("Not found");
    return;
  }
  const nonce = randomBytes(16).toString("base64");
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    // Styles can't fetch anything here, and what draws SVG writes them inline.
    "content-security-policy": `default-src 'none'; sandbox allow-scripts; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Figure</title>
<style>body { margin: 0; font: 15px system-ui; } #figure { display: flow-root; }</style>
<div id="figure"></div>
<script nonce="${nonce}">${bridge}</script>
<script nonce="${nonce}">${inScript(program)}</script></html>`);
}
