/** The widest a table is drawn: FigureFactory's own. */
export const STYLE = `
.bj { font: 14px/1.45 system-ui, sans-serif; color: CanvasText; max-width: 480px; }
.bj [hidden] { display: none; }
.bj-table svg { display: block; width: 100%; height: auto; }
.bj-below { display: grid; gap: 10px; padding: 10px 2px 4px; }
.bj-below p { margin: 0; overflow-wrap: anywhere; }
/* Room for the longest of what is said, so that the buttons stay under the hand. */
.bj-said { min-height: 6.4em; }
.bj-said.short { min-height: 1.45em; }
.bj-said p + p { margin-top: 4px; }
.bj-said .right, .bj-said .wrong { padding: 4px 0 4px 10px; border-left: 3px solid #16a34a; }
.bj-said .wrong { border-color: #d97706; }
.bj-said .state { font-weight: 600; }
.bj-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-height: 36px; }
.bj-bar > .gap { flex: 1; }
.bj button, .bj input, .bj select { box-sizing: border-box; font: inherit; color: inherit; background: none; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 8px; height: 36px; padding: 0 12px; }
.bj button { cursor: pointer; white-space: nowrap; }
.bj button:hover { background: color-mix(in srgb, currentColor 9%, transparent); }
.bj button:disabled { opacity: .4; cursor: default; background: none; }
.bj button.main { background: #2563eb; border-color: #2563eb; color: #fff; }
.bj button[aria-pressed="true"] { background: color-mix(in srgb, #2563eb 18%, transparent); border-color: #2563eb; }
.bj .quiet { font-size: 13px; }
.bj .quiet button, .bj .quiet select { height: 30px; padding: 0 9px; }
.bj select option { color: CanvasText; background: Canvas; }
.bj input { width: 6.5em; }
.bj .tally { opacity: .75; font-variant-numeric: tabular-nums; }

/* A hand being played: the table, then what can be done, then what the coach says, then what is set. */
.bj-felt { --w: clamp(52px, 17vw, 82px); --room: calc(min(100vw, 480px) - 44px); display: grid; gap: 8px; justify-items: center; padding: 12px 16px 16px; border-radius: 18px; color: #f6f1e4; background: radial-gradient(120% 90% at 50% 0, #11745d, #084a3b); box-shadow: inset 0 0 0 1px #ffffff1f; font-variant-numeric: tabular-nums; }
.bj-felt.split { --w: clamp(46px, 14vw, 66px); }
.split .bj-hands { --room: calc(min(100vw, 480px) / 2 - 38px); }
/* Two hands side by side in a narrow frame have no room for many cards: one above the other, then. */
@media (max-width: 420px) {
  .split.long .bj-hands { --room: calc(100vw - 60px); flex-direction: column; }
}
.bj-top { display: flex; justify-content: space-between; width: 100%; min-height: 1.45em; font-size: 13px; opacity: .85; }
.bj-hand { display: grid; gap: 8px; justify-items: center; min-width: 0; }
.bj-hands { display: flex; justify-content: center; gap: 12px; width: 100%; }
.split .bj-hand { transition: opacity .2s; }
.split .bj-hands .bj-hand { flex: 1; padding: 10px 4px; border-radius: 14px; }
.split .bj-hands .active { box-shadow: 0 0 0 2px #f0c66f; background: #ffffff14; }
.bj-hand.waits { opacity: .6; }
.bj-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 8px; min-height: 32px; font-weight: 600; }
.bj-total { padding: 1px 10px; border-radius: 20px; background: #00000047; }
.bj-how { padding: 1px 10px; border-radius: 20px; background: #f6f1e4; color: #17312a; }
.win .bj-how { background: #f0c66f; }
.bj-chip { display: grid; place-items: center; box-sizing: border-box; min-width: 32px; height: 32px; border-radius: 20px; background: #b92f3c; border: 2px dashed #fffdf6; font-size: 12px; }
.bj-middle { min-height: 30px; display: grid; place-items: center; text-align: center; font-size: 12.5px; color: #cfe5dc; }
.bj-middle.result { font-size: 19px; font-weight: 700; color: #ffdf9b; }
.bj-cards { display: flex; justify-content: center; }
.bj-card { position: relative; flex: none; width: var(--w); height: calc(var(--w) * 1.4); border-radius: calc(var(--w) * .1); background: #fffdf6; color: #14213a; box-shadow: 0 2px 5px #0006; font-weight: 700; line-height: 1; }
/* Side by side while there is room, then over one another, each with its rank showing. */
.bj-card + .bj-card { margin-left: min(6px, calc((var(--room) - var(--w)) / (var(--n) - 1) - var(--w))); }
.bj-card.red { color: #bd2340; }
.bj-card .corner { position: absolute; top: 8%; left: 9%; display: grid; justify-items: center; gap: 2px; font-size: calc(var(--w) * .27); letter-spacing: -.05em; }
.bj-card .corner div { font-size: .85em; }
.bj-card .pip { position: absolute; right: 9%; bottom: 7%; font-size: calc(var(--w) * .56); }
.bj-card.back { background: repeating-linear-gradient(45deg, #3b55a8 0 4px, #243777 4px 8px); border: 4px solid #fffdf6; box-sizing: border-box; }
@media (prefers-reduced-motion: no-preference) {
  .bj-card.dealt { animation: bj-deal .28s var(--wait, 0ms) ease-out backwards; }
  .bj-middle.result { animation: bj-say .2s var(--wait, 0ms) backwards; }
}
@keyframes bj-deal { from { opacity: 0; transform: translate(40px, -50px) rotate(8deg); } }
@keyframes bj-say { from { opacity: 0; } }
.bj .unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.play .bj-bar:not(.quiet) { gap: 8px; }
.bj button.move, .bj .play button.main { flex: 1 1 84px; height: 46px; border-radius: 12px; font-weight: 600; font-size: 15px; padding: 0 8px; }
.bj button.move { background: color-mix(in srgb, currentColor 10%, transparent); }
.bj button.move:hover { background: color-mix(in srgb, currentColor 18%, transparent); }
.bj .play button.main { background: #0f7a5f; border-color: #0f7a5f; }
.bj .play input { height: 46px; }
.play .bj-said { min-height: 4.6em; }
.play .bj-said .state { font-weight: 500; }
.play .bj-said .right, .play .bj-said .wrong { padding: 8px 12px; border-radius: 0 10px 10px 0; background: color-mix(in srgb, #16a34a 12%, transparent); }
.play .bj-said .wrong { background: color-mix(in srgb, #d97706 14%, transparent); }
.play .quiet { padding-top: 10px; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
.bj .play .quiet button { border-radius: 20px; }
.bj .play .quiet button[aria-pressed="true"] { background: color-mix(in srgb, #0f7a5f 28%, transparent); border-color: #0f9a77; }
.bj-bets { display: flex; align-items: center; gap: 4px; }
.bj-bets span { margin-right: 4px; opacity: .8; }
.bj .leave { margin-left: auto; }
`;
