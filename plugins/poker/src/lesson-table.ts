import { replay } from "@openmente/simulation-sdk";
import { describe, drawStep, handView, type Hand } from "./table.ts";

export function replayTable(
  root: HTMLElement,
  hand: Hand,
  dark: boolean,
  graded: boolean,
  kept: unknown,
  save: (state: unknown, words: string) => void,
) {
  const cursor = replay(hand.frames.length, graded ? { step: hand.frames.length - 1 } : kept);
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
    cursor.undo();
    update(true);
  };
  buttons[1]!.onclick = () => {
    cursor.redo();
    update(true);
  };
  buttons[2]!.onclick = () => {
    cursor.reset();
    update(true);
  };
  function update(keep: boolean) {
    const index = cursor.index;
    const frame = handView(hand, index);
    board.innerHTML = drawStep(hand, index, dark);
    message.textContent = frame.action + " · Pot " + frame.pot;
    progress.textContent = index + 1 + " / " + hand.frames.length;
    buttons[0]!.disabled = !cursor.canUndo;
    buttons[1]!.disabled = !cursor.canRedo;
    root.querySelector("nav")!.hidden = graded || hand.frames.length === 1;
    if (keep && !graded) save(cursor.snapshot(), describe(frame));
  }
  update(false);
}
