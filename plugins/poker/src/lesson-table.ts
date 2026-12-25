import { dataTable, tableStyles } from "@openmente/simulation-sdk/figures";
import { controlStyles, timeline, toggle } from "@openmente/simulation-sdk/controls";
import { replay } from "@openmente/simulation-sdk";
import { presentation, type Hand } from "./table.ts";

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
    svg{width:100%;height:auto;display:block}
    ${controlStyles}
    ${tableStyles}
    [hidden]{display:none}
  </style><main><div></div><p aria-live="polite"></p></main>`;
  const board = root.querySelector("div")!,
    message = root.querySelector("p")!;
  type Seat = ReturnType<typeof presentation>["view"]["seats"][number];
  const details = graded
    ? null
    : dataTable<Seat>("Chip balances", [
        { label: "Seat", value: (s) => s.id },
        { label: "Stack", value: (s) => s.stack, bars: true },
        { label: "Paid", value: (s) => s.paidThisStreet },
        { label: "To match", value: (s) => (s.folded ? "Folded" : s.toMatch) },
      ]);
  if (details) {
    if (cursor.length > 1) message.after(timeline("Hand step", cursor, () => update(true)).element);
    details.element.hidden = true;
    root.querySelector("main")!.append(
      toggle("Show chip details", false, (show) => {
        details.element.hidden = !show;
      }),
      details.element,
    );
  }
  function update(keep: boolean) {
    const { view, still } = presentation(hand, cursor.index, dark);
    board.innerHTML = still.svg;
    message.textContent = view.action + " · Pot " + view.pot;
    details?.update(view.seats);
    if (keep && !graded) save(cursor.snapshot(), still.words);
  }
  update(false);
}
