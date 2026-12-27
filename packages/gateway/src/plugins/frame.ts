import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { PluginHost } from "./host.ts";

/**
 * The page a plugin's figure runs in: the plugin's program in a sealed frame, with no way to the app's page and no
 * network. The page asks for it without the launch's token, as for the app's own plane, so it holds nothing of the
 * learner's: the figure's text is handed over after it has loaded.
 *
 * A plugin's program meets the app only through `openmente.onShow(draw)`. `draw(root, { kind, block, dark, graded })` draws into
 * `root`, whose height the frame then has (`graded`: it stands in a question that counts, and must not help with it); when it throws, the picture kept of the figure stays.
 *
 * A figure of a kind that `asks` can also `openmente.ask(data)`, a promise of what the plugin's `ask` answers, which
 * rejects with words for the learner; and `openmente.keep(state, words)`, which is there as `kept` the next time the
 * figure is shown, and as `latest` in the plugin's other figures. `words` is what the tutor is told of it.
 *
 * `openmente.python(code)` has the app run Python in the checker's sandbox (D198): a promise of what the code leaves in
 * `result`, plain JSON, which rejects with words for the learner. An app before it has no such function.
 *
 * `openmente.record(id, data)` keeps something for good (a game played), or with `null` removes it, and `openmente.records()`
 * is a promise of all there are, `{ id, at, data }`, from any of the plugin's figures, the last kept first.
 *
 * What a figure opened by itself from a goal's page (`started`) gives `openmente.onTutor(hear)` is called with `"asked"` when the learner
 * asks the tutor something with it open, and with `"answered"` when that was answered.
 *
 * An exercise of the plugin's own (contract 3) is answered on its figure: `draw` is then given `answer`, `{ given, isOpen }`,
 * and the figure calls `openmente.give(text)` with the learner's answer, again at each change, and with `""` when it is taken
 * back. It is graded only when the learner submits it. With `isOpen` false it shows what was given, and takes no other.
 *
 * `openmente.tell(data)` is heard by the plugin's other figures on the page, by what they gave `openmente.onTold(hear)`:
 * so a figure in the tutor's reply can point at the one the learner has open. They hear `null` when one of them is gone.
 *
 * `openmente.enlarge(ended)` shows the figure large, over the page, until `openmente.enlarge(null)`. `ended` is called when the learner closes it from outside.
 */
const bridge = String.raw`
const openmente = (() => {
  "use strict";
  const root = document.getElementById("figure");
  let draw, shown, hear, tutor, ended, drawn = false;
  const say = (type, more) => parent.postMessage({ om: "widget", type, ...more }, "*");
  const size = () => { if (drawn) say("size", { height: Math.ceil(root.getBoundingClientRect().height) }); };
  const asked = new Map();
  let next = 1;
  const wait = (type, more) => new Promise((resolve, reject) => {
    const id = next++;
    asked.set(id, { resolve, reject });
    say(type, { id, ...more });
  });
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
    if (source !== parent || data?.om !== "widget") return;
    if (data.type === "answer") {
      const waiting = asked.get(data.id);
      asked.delete(data.id);
      if (data.error === undefined) waiting?.resolve(data.answer);
      else waiting?.reject(new Error(String(data.error)));
      return;
    }
    if (data.type === "tutor") {
      tutor?.(String(data.what));
      return;
    }
    if (data.type === "small") {
      ended?.();
      ended = null;
      // What it said of its height while it was large wasn't for its place on the page.
      size();
      return;
    }
    if (data.type === "told") {
      hear?.(data.data);
      return;
    }
    if (data.type !== "show") return;
    shown = { kind: String(data.kind), block: String(data.block), dark: data.dark === true, graded: data.graded === true, started: data.started === true, answer: data.answer ? { given: typeof data.answer.given === "string" ? data.answer.given : null, isOpen: data.answer.isOpen === true } : null, kept: data.kept?.state ?? null, latest: data.kept?.latest ?? null };
    document.documentElement.style.colorScheme = shown.dark ? "dark" : "light";
    run();
  });
  new ResizeObserver(size).observe(root);
  return Object.freeze({
    onShow(given) { draw = given; run(); },
    ask(data) { return wait("ask", { data }); },
    analyze(data) {
      if (!shown?.started || shown.graded || !navigator.userActivation?.isActive)
        return Promise.reject(new Error("Start analysis from the open table."));
      return wait("ask", { data, extended: true });
    },
    python(code) { return wait("python", { code: String(code) }); },
    records() { return wait("records", {}); },
    record(id, data) { say("record", { key: String(id), data }); },
    give(text) { say("give", { text: String(text) }); },
    tell(data) { say("tell", { data }); },
    enlarge(given) { ended = given; say("large", { on: Boolean(given) }); },
    onTold(given) { hear = given; },
    onTutor(given) { tutor = given; },
    keep(state, words = "") { say("keep", { state, words: String(words) }); },
  });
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
