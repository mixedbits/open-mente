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
.bj-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-height: 36px; }
.bj-bar > .gap { flex: 1; }
.bj button, .bj input { box-sizing: border-box; font: inherit; color: inherit; background: none; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 8px; height: 36px; padding: 0 12px; }
.bj button { cursor: pointer; white-space: nowrap; }
.bj button:hover { background: color-mix(in srgb, currentColor 9%, transparent); }
.bj button:disabled { opacity: .4; cursor: default; background: none; }
.bj button.main { background: #2563eb; border-color: #2563eb; color: #fff; }
.bj button[aria-pressed="true"] { background: color-mix(in srgb, #2563eb 18%, transparent); border-color: #2563eb; }
.bj .quiet { font-size: 13px; }
.bj .quiet button { height: 30px; padding: 0 9px; }
.bj input { width: 6.5em; }
.bj .tally { opacity: .75; font-variant-numeric: tabular-nums; }

/* A hand being played: the table, whose move it is, what can be done, what the coach says, then what is set. */
.bj-state { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 0 12px; min-height: 26px; font-weight: 600; }
.bj-state .result { font-size: 18px; }
.bj-state .tally { font-weight: 400; }
@media (prefers-reduced-motion: no-preference) {
  .bj .dealt { animation: bj-deal .28s var(--wait, 0ms) ease-out backwards; }
  .bj .told { animation: bj-say .2s var(--wait, 0ms) backwards; }
}
@keyframes bj-deal { from { opacity: 0; transform: translate(40px, -50px); } }
@keyframes bj-say { from { opacity: 0; } }
.play .bj-bar:not(.quiet) { gap: 8px; }
.bj .play .bj-bar:not(.quiet) button { height: 46px; border-radius: 12px; }
.bj button.move, .bj .play button.main { flex: 1 1 84px; font-weight: 600; font-size: 15px; padding: 0 8px; }
.bj button.move { background: color-mix(in srgb, currentColor 10%, transparent); }
.bj button.move:hover { background: color-mix(in srgb, currentColor 18%, transparent); }
.bj .play button.main { background: #0f7a5f; border-color: #0f7a5f; }
.bj .play input { height: 46px; }
.play .bj-said { min-height: 4.6em; }
.play .bj-said .right, .play .bj-said .wrong { padding: 8px 12px; border-radius: 0 10px 10px 0; background: color-mix(in srgb, #16a34a 12%, transparent); }
.play .bj-said .wrong { background: color-mix(in srgb, #d97706 14%, transparent); }
.play .quiet:empty { display: none; }
.play .quiet { padding-top: 10px; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
.bj .play .quiet button { border-radius: 20px; }
.bj .play .quiet button[aria-pressed="true"] { background: color-mix(in srgb, #0f7a5f 28%, transparent); border-color: #0f9a77; }
.bj-bets { display: flex; align-items: center; gap: 4px; }
.bj-bets span { margin-right: 4px; opacity: .8; }
.bj .leave { margin-left: auto; }
`;
