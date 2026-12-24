import { cardsOnly, draw, table, visibleBlock } from "./table.ts";
import { describe, net } from "./rules.ts";
interface Shown {
  block: string;
  dark: boolean;
  graded: boolean;
  started?: boolean;
  kept: unknown;
}
declare const openmente: {
  keep(state: unknown, words: string): void;
  onShow(fn: (root: HTMLElement, shown: Shown) => void): void;
};

openmente.onShow((root, shown) => {
  const t = table(shown.block);
  const kept = (shown.kept as { index?: number })?.index;
  let index = typeof kept === "number" && Number.isInteger(kept) && kept >= 0 && kept < t.frames.length ? kept : 0;
  root.innerHTML = `<style>
  main{max-width:480px;margin:auto;text-align:center;font:14px/1.45 system-ui;color:${shown.dark ? "#edf5fc" : "#1e3443"};color-scheme:${shown.dark ? "dark" : "light"}}
  svg{display:block;width:100%;height:auto}
  nav{display:flex;justify-content:center;align-items:center;gap:6px;flex-wrap:wrap;margin-block:10px}
  button,select,input{font:inherit;color:inherit;background:transparent;border:1px solid #81989499;border-radius:9px;padding:7px 12px;min-height:38px;cursor:pointer}
  button:hover{background:#57b99824}button:disabled{opacity:.4;cursor:default}
  output{display:block;min-height:3em} [hidden]{display:none}
  </style><main><div></div><nav></nav><output aria-live="polite"></output></main>`;
  const board = root.querySelector("div")!,
    nav = root.querySelector("nav")!,
    message = root.querySelector("output")!;
  if (shown.graded) {
    board.innerHTML = cardsOnly(t, t.frames.length - 1, shown.dark).svg;
    nav.hidden = message.hidden = true;
    return;
  }
  if (t.frames.at(-1)!.hands.length > 1) board.style.aspectRatio = "480 / 606";
  function button(parent: HTMLElement, label: string, action: () => void) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.onclick = action;
    parent.append(el);
    return el;
  }
  const back = button(nav, "Back", () => {
    index--;
    update();
  });
  const next = button(nav, "Next", () => {
    index++;
    update();
  });
  button(nav, "Replay", () => {
    index = 0;
    update();
  });
  const progress = document.createElement("span");
  nav.append(progress);
  function update(save = true) {
    const frame = t.frames[index]!;
    board.innerHTML = draw(t, index, shown.dark);
    nav.hidden = t.frames.length === 1;
    back.disabled = index === 0;
    next.disabled = index === t.frames.length - 1;
    progress.textContent = index + 1 + " / " + t.frames.length;
    const results = frame.hands.map((h) => net(frame, h));
    message.textContent =
      results.every((n) => n !== null) && !shown.graded
        ? frame.action + " · Net " + results.reduce((a, b) => a + b, 0) + " chips"
        : frame.action;
    if (save)
      openmente.keep({ index }, describe(frame) + " Blackjack[" + visibleBlock(t, index).replaceAll("\n", "|") + "]");
    board.setAttribute("aria-label", describe(frame));
  }
  update(false);
});
