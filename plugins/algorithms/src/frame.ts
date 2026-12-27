import { replay } from "@openmente/simulation-sdk";
import { controlStyles, timeline } from "@openmente/simulation-sdk/controls";
import { NAMES, readBlock } from "./block.ts";
import { codeOf } from "./code.ts";
import { picture, stateOf, wordsOf } from "./picture.ts";
import { runOf } from "./runs.ts";

declare const openmente: {
  keep(state: unknown, words: string): void;
  onShow(draw: (root: HTMLElement, shown: { block: string; dark: boolean; graded: boolean; kept: unknown }) => void): void;
};

const style = (dark: boolean) => `
  main{--sim-accent:${dark ? "#a9b8ff" : "#3f51b5"};--sim-on-accent:${dark ? "#141a33" : "#fff"};--line:${dark ? "#343d52" : "#dfe3ec"};
    box-sizing:border-box;width:100%;max-width:900px;margin:auto;padding:12px;border:1px solid var(--line);border-radius:14px;
    background:${dark ? "#141926" : "#fff"};color:${dark ? "#eef1f8" : "#1c2333"};color-scheme:${dark ? "dark" : "light"};
    font:14px/1.5 system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:12px 20px;align-items:flex-start}
  .run{flex:1 1 320px;min-width:0}
  h1{font-size:14px;margin:0 0 4px}
  svg{display:block;width:100%;height:auto}
  .say{margin:8px 0;min-height:4.5em}
  .counts{display:flex;flex-wrap:wrap;gap:6px;margin:0;font-size:12px;font-variant-numeric:tabular-nums}
  .counts span{border:1px solid var(--line);border-radius:20px;padding:2px 10px}
  pre{flex:1 1 300px;min-width:0;margin:0;padding:8px 0;overflow-x:auto;border-radius:10px;background:${dark ? "#1b2130" : "#f5f6fa"};font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  pre code{display:block;width:max-content;min-width:100%;font:inherit}
  pre code>span{display:block;padding:0 10px;border-left:3px solid transparent}
  pre [aria-current]{background:${dark ? "#574100" : "#ffe9a8"};border-color:${dark ? "#ffd166" : "#a15c00"}}
  pre:focus-visible{outline:2px solid var(--sim-accent)}
  ${controlStyles}`;

openmente.onShow((root, { block, dark, graded, kept }) => {
  const asked = readBlock(block);
  const run = runOf(asked);
  // In a question that counts it stays at its start: what comes next may be what is asked.
  const cursor = replay(graded ? 1 : run.steps.length, graded ? null : kept);
  root.innerHTML = `<style>${style(dark)}</style><main><div class="run"><h1></h1><div class="picture"></div><p class="say" aria-live="polite"></p><p class="counts"></p></div><pre tabindex="0" aria-label="The code"><code></code></pre></main>`;
  const find = (at: string) => root.querySelector<HTMLElement>(at)!;
  find("h1").textContent = NAMES[asked.run];
  const lines = codeOf(asked.run).map((line) => {
    const element = document.createElement("span");
    element.textContent = line || " ";
    return element;
  });
  find("code").append(...lines);

  const board = find(".picture");
  const draw = () => {
    const { line, say, counts } = run.steps[cursor.index]!;
    board.innerHTML = picture(run, cursor.index, Math.max(240, Math.min(560, Math.floor(board.clientWidth) || 480)), dark);
    board.firstElementChild!.setAttribute("role", "img");
    board.firstElementChild!.setAttribute("aria-label", stateOf(run, cursor.index));
    find(".say").textContent = say;
    find(".counts").replaceChildren(...Object.entries(counts).map(([name, n]) => Object.assign(document.createElement("span"), { textContent: `${name}: ${n}` })));
    lines.forEach((each, i) => (i === line ? each.setAttribute("aria-current", "step") : each.removeAttribute("aria-current")));
  };
  if (!graded) {
    const rows = block.split(/\r?\n/).map((row) => row.trim()).filter((row) => /^(run|input|target|size)\s*:/i.test(row)).join(", ");
    const before = (kept as { furthest?: unknown } | null)?.furthest;
    let furthest = Math.max(cursor.index, Number.isInteger(before) ? Math.min(before as number, run.steps.length - 1) : 0);
    find(".say").before(timeline("Step", cursor, () => {
      draw();
      furthest = Math.max(furthest, cursor.index);
      openmente.keep({ ...cursor.snapshot(), furthest }, `An algorithms.run figure (${rows}). The learner is at step ${cursor.index + 1} of ${run.steps.length}, and has seen ${furthest + 1 === run.steps.length ? "them all" : `none after step ${furthest + 1}`}. ${wordsOf(run, cursor.index)}`);
    }).element);
  }
  draw();
  let width = board.clientWidth;
  new ResizeObserver(() => {
    if (board.clientWidth === width) return;
    width = board.clientWidth;
    draw();
  }).observe(board);
});
