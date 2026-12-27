import { replay } from "@openmente/simulation-sdk";
import { controlStyles, timeline } from "@openmente/simulation-sdk/controls";
import { NAMES, readBlock } from "./block.ts";
import { codeOf } from "./code.ts";
import { codeStyle, highlighted } from "./highlight.ts";
import { draw } from "./motion.ts";
import { picture, stateOf, wordsOf } from "./picture.ts";
import { runOf, type Step } from "./runs.ts";
import { colors, type Colors } from "./theme.ts";

declare const openmente: {
  keep(state: unknown, words: string): void;
  onShow(draw: (root: HTMLElement, shown: { block: string; dark: boolean; graded: boolean; kept: unknown }) => void): void;
};

const style = (c: Colors, dark: boolean) => `
  main{--sim-accent:${c.litEdge};--sim-on-accent:${c.onAccent};
    box-sizing:border-box;width:100%;max-width:920px;margin:auto;padding:14px;border:1px solid ${c.line};border-radius:14px;
    background:${c.surface};color:${c.text};color-scheme:${dark ? "dark" : "light"};
    font:14px/1.5 ui-sans-serif,system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:12px 16px;align-items:flex-start}
  header{flex:1 1 100%;display:flex;flex-wrap:wrap;align-items:center;align-content:flex-start;justify-content:space-between;gap:6px 12px}
  h1{font-size:15px;font-weight:650;line-height:1.4;margin:0}
  .chips{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none;font-size:12px;font-variant-numeric:tabular-nums}
  .chips>*{border:1px solid ${c.line};border-radius:20px;padding:1px 9px;color:${c.muted}}
  .chips b{color:${c.text};font-weight:650}
  .todo{margin-bottom:10px}
  .todo[hidden]{display:none}
  .todo [aria-current]{background:${c.lit};border-color:${c.litEdge};color:${c.text}}
  .run{flex:1 1 320px;min-width:0}
  .stage{background:${c.stage};border:1px solid ${c.line};border-radius:10px;padding:10px}
  svg{display:block;width:100%;height:auto}
  .say{margin:12px 2px 10px}
  .sim-controls[role=group]{margin-bottom:0}
  figure{flex:1 1 300px;min-width:0;margin:0;border:1px solid ${c.line};border-radius:10px;background:${c.stage};overflow:hidden}
  figcaption{padding:6px 12px;border-bottom:1px solid ${c.line};color:${c.muted};font-size:12px;font-weight:600}
  pre{margin:0;padding:8px 0;overflow-x:auto;font:12px/1.65 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  pre code{display:block;width:max-content;min-width:100%;font:inherit}
  pre code>span{display:block;padding:0 12px 0 9px;border-left:3px solid transparent;transition:background .2s}
  pre [aria-current]{background:${c.lit};border-color:${c.litEdge}}
  pre:focus-visible{outline:2px solid ${c.accent};outline-offset:-2px}
  @media (prefers-reduced-motion:reduce){pre code>span{transition:none}}
  ${codeStyle(c)}${controlStyles}
  .sim-controls .sim-play,.sim-controls .sim-play:enabled:hover{background:#f5a524}`;

const made = (tag: string, text: string) => Object.assign(document.createElement(tag), { textContent: text });

openmente.onShow((root, { block, dark, graded, kept }) => {
  const asked = readBlock(block);
  const run = runOf(asked);
  const { steps, todo = [] } = run;
  // In a question that counts it stays at its start: what comes next may be what is asked.
  const cursor = replay(graded ? 1 : steps.length, graded ? null : kept);
  root.innerHTML = `<style>${style(colors(dark), dark)}</style><main><header><h1></h1><p class="chips counts"></p></header>
    <div class="run"><ul class="chips todo" aria-label="To do"></ul><div class="stage"><div></div></div><p class="say" aria-live="polite"></p></div>
    <figure><figcaption>Python</figcaption><pre tabindex="0" aria-label="The code"><code></code></pre></figure></main>`;
  const find = (at: string) => root.querySelector<HTMLElement>(at)!;
  find("h1").textContent = NAMES[asked.run];
  const lines = codeOf(asked.run).map((line) => {
    const element = document.createElement("span");
    element.append(...highlighted(line));
    return element;
  });
  find("code").append(...lines);
  const tasks = todo.map((task) => made("li", task));
  find(".todo").append(...tasks);
  find(".todo").hidden = !tasks.length;
  const mark = (all: HTMLElement[], at: number | undefined) => all.forEach((each, i) => (i === at ? each.setAttribute("aria-current", "step") : each.removeAttribute("aria-current")));

  const board = find(".stage>div");
  const say = find(".say");
  let drawn = -1;
  const count = ({ counts }: Step) => find(".counts").replaceChildren(...Object.entries(counts).map(([name, n]) => {
    const chip = made("span", `${name} `);
    chip.append(made("b", String(n)));
    return chip;
  }));
  const show = () => {
    const step = steps[cursor.index]!;
    // One step on is played out; a jump is just drawn.
    const isNext = cursor.index === drawn + 1 && drawn >= 0 && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    draw(board, picture(asked, run, cursor.index, Math.max(240, Math.min(560, Math.floor(board.clientWidth) || 480)), dark), isNext ? (step.moved ?? {}) : null);
    drawn = cursor.index;
    board.firstElementChild!.setAttribute("role", "img");
    board.firstElementChild!.setAttribute("aria-label", stateOf(run, cursor.index));
    say.textContent = step.say;
    count(step);
    mark(lines, step.line);
    mark(tasks, step.doing);
  };
  /** Room for the longest of what will be said and counted, so that the buttons under it stay where they are. In a question, only for what is seen. */
  const makeRoom = () => {
    const seen = graded ? steps.slice(0, 1) : steps;
    const header = find("header");
    header.style.minHeight = say.style.minHeight = "";
    count(seen.at(-1)!);
    header.style.minHeight = `${header.offsetHeight}px`;
    say.style.minHeight = `${Math.max(...seen.map((step) => ((say.textContent = step.say), say.offsetHeight)))}px`;
  };
  if (!graded) {
    const rows = block.split(/\r?\n/).map((row) => row.trim()).filter((row) => /^(run|input|target|size)\s*:/i.test(row)).join(", ");
    const before = (kept as { furthest?: unknown } | null)?.furthest;
    let furthest = Math.max(cursor.index, Number.isInteger(before) ? Math.min(before as number, steps.length - 1) : 0);
    say.after(timeline("Step", cursor, () => {
      show();
      furthest = Math.max(furthest, cursor.index);
      openmente.keep({ ...cursor.snapshot(), furthest }, `An algorithms.run figure (${rows}). The learner is at step ${cursor.index + 1} of ${steps.length}, and has seen ${furthest + 1 === steps.length ? "them all" : `none after step ${furthest + 1}`}. ${wordsOf(run, cursor.index)}`);
    }).element);
  }
  makeRoom();
  show();
  let width = board.clientWidth;
  new ResizeObserver(() => {
    if (board.clientWidth === width) return;
    width = board.clientWidth;
    makeRoom();
    drawn = -1;
    show();
  }).observe(board);
});
