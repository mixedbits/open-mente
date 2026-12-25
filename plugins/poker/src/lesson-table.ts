import { describe, drawStep, handView, type Hand } from "./table.ts";

export function replayTable(
  root: HTMLElement,
  hand: Hand,
  dark: boolean,
  graded: boolean,
  kept: unknown,
  save: (state: unknown, words: string) => void,
) {
  const restored = (kept as { step?: unknown } | null)?.step;
  let index = graded
    ? hand.frames.length - 1
    : typeof restored === "number" && Number.isInteger(restored) && restored >= 0 && restored < hand.frames.length
      ? restored
      : 0;
  root.innerHTML = `<style>
    main{width:100%;max-width:560px;margin:auto;text-align:center;font:14px/1.5 system-ui;color:${dark ? "#edf8f3" : "#16322c"};color-scheme:${dark ? "dark" : "light"}}
    svg{width:100%;height:auto;display:block}nav{display:flex;justify-content:center;align-items:center;gap:6px;flex-wrap:wrap;margin:8px 0}
    button{font:inherit;color:inherit;background:transparent;border:1px solid #77968e;border-radius:7px;padding:6px 10px}
    button:disabled{opacity:.45}[hidden]{display:none}
  </style><main><div></div><nav><button type="button">Back</button><button type="button">Next</button><button type="button">Replay</button><span></span></nav><p aria-live="polite"></p></main>`;
  const board = root.querySelector("div")!,
    message = root.querySelector("p")!,
    progress = root.querySelector("span")!;
  const buttons = root.querySelectorAll("button");
  buttons[0]!.onclick = () => {
    index--;
    update(true);
  };
  buttons[1]!.onclick = () => {
    index++;
    update(true);
  };
  buttons[2]!.onclick = () => {
    index = 0;
    update(true);
  };
  function update(keep: boolean) {
    const frame = handView(hand, index);
    board.innerHTML = drawStep(hand, index, dark);
    message.textContent = frame.action + " · Pot " + frame.pot;
    progress.textContent = index + 1 + " / " + hand.frames.length;
    buttons[0]!.disabled = index === 0;
    buttons[1]!.disabled = index === hand.frames.length - 1;
    root.querySelector("nav")!.hidden = graded || hand.frames.length === 1;
    if (keep && !graded) save({ step: index }, describe(frame));
  }
  update(false);
}
