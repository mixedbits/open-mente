import { controlStyles, timeline, toggle } from "@openmente/simulation-sdk/controls";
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
    svg{width:100%;height:auto;display:block}
    ${controlStyles}
    table{width:100%;font:inherit;font-variant-numeric:tabular-nums;border-collapse:collapse}
    th,td{padding:4px 2px;border-bottom:1px solid #77968e;overflow-wrap:anywhere}
    [hidden]{display:none}
  </style><main><div></div><p aria-live="polite"></p>
  <table hidden><thead><tr><th>Seat</th><th>Stack</th><th>Paid</th><th>To match</th></tr></thead><tbody></tbody></table></main>`;
  const board = root.querySelector("div")!,
    message = root.querySelector("p")!,
    details = root.querySelector("table")!;
  if (!graded) {
    if (cursor.length > 1) message.after(timeline("Hand step", cursor, () => update(true)).element);
    details.before(
      toggle("Show chip details", false, (show) => {
        details.hidden = !show;
      }),
    );
  }
  function update(keep: boolean) {
    const frame = handView(hand, cursor.index);
    board.innerHTML = drawStep(hand, cursor.index, dark);
    message.textContent = frame.action + " · Pot " + frame.pot;
    if (graded) return;
    const rows = details.tBodies[0]!;
    rows.replaceChildren();
    for (const seat of frame.seats) {
      const row = rows.insertRow();
      for (const item of [seat.id, seat.stack, seat.paidThisStreet, seat.folded ? "Folded" : seat.toMatch])
        row.insertCell().textContent = String(item);
    }
    if (keep) save(cursor.snapshot(), describe(frame));
  }
  update(false);
}
