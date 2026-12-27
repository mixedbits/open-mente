import { theme } from "./theme.ts";
import { dataTable, tableStyles } from "@openmente/simulation-sdk/figures";
import { controlStyles, timeline, toggle } from "@openmente/simulation-sdk/controls";
import { replay } from "@openmente/simulation-sdk";
import { draw } from "./motion.ts";
import { presentation, type Hand } from "./table.ts";
import { ME, standingOf, type Talker } from "./pointing.ts";

export function replayTable(
  root: HTMLElement,
  hand: Hand,
  dark: boolean,
  graded: boolean,
  kept: unknown,
  save: (state: unknown, words: string) => void,
  /** The step can be played on from, and doing so. */
  playOn?: { canFrom(step: number): boolean; play(step: number): void },
  /** What stands under it. */
  under: HTMLElement[] = [],
  /** Lets the tutor point at this table while it is open. */
  talk?: Talker,
) {
  const cursor = replay(hand.frames.length, graded ? { step: hand.frames.length - 1 } : kept);
  root.innerHTML = `<style>
    ${theme(dark)}
    ${controlStyles}
    ${tableStyles}
    .status{display:flex;align-items:center;gap:8px;margin:14px 0 0;font-weight:600;flex-wrap:wrap}
    .status small{color:var(--sim-accent);font-size:11px;letter-spacing:.07em;text-transform:uppercase}
    .status strong{margin-left:auto;background:var(--soft);color:var(--sim-accent);border-radius:20px;padding:3px 10px;font-size:13px}
    .sim-controls[role=group]{margin:0 0 14px}
    label.sim-controls{flex-direction:row-reverse;justify-content:space-between;border-top:1px solid var(--line);padding-top:7px;margin:0;font-size:13px}
    .sim-data tr:last-child td{border:0}
  </style><main><div></div><p class="status" aria-live="polite" aria-atomic="true"><small></small> <span></span> <strong></strong></p></main>`;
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
  const onward = document.createElement("button");
  onward.type = "button";
  onward.textContent = "Play from here";
  onward.onclick = () => playOn!.play(cursor.index);
  if (details && playOn) {
    const row = document.createElement("div");
    row.className = "sim-controls";
    row.append(onward);
    root.querySelector("main")!.append(row);
  }
  root.querySelector("main")!.append(...under);
  let drawn = -1;
  let pointed: string[] = [];
  const at = standingOf(hand);
  function update(keep: boolean) {
    onward.disabled = !playOn?.canFrom(cursor.index);
    const { view, still } = presentation(hand, cursor.index, dark, pointed);
    // One step on is played out; a jump is just drawn.
    draw(board, still.svg, cursor.index !== drawn + 1 || matchMedia("(prefers-reduced-motion: reduce)").matches);
    drawn = cursor.index;
    message.querySelector("small")!.textContent = view.street;
    message.querySelector("span")!.textContent = view.action === view.street ? "" : view.action;
    message.querySelector("strong")!.textContent = "Pot " + view.pot;
    details?.update(view.seats);
    if (keep && !graded) save(cursor.snapshot(), still.words);
  }
  update(false);
  if (talk && !graded) {
    const hear = (told: Parameters<Parameters<Talker["onTold"]>[0]>[0]): void => {
      if (!board.isConnected) return;
      if (told && "who" in told) talk.tell({ live: at, by: ME });
      else if (told && "show" in told && told.at === at) {
        pointed = told.show;
        update(false);
      }
    };
    talk.onTold(hear);
    talk.tell({ live: at, by: ME });
  }
}
