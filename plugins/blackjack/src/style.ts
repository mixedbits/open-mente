/** The widest a table is drawn: FigureFactory's own. */
export const STYLE = `
.bj { font: 14px/1.45 system-ui, sans-serif; color: CanvasText; max-width: 480px; --sim-accent: #0f7a5f; --sim-on-accent: #fff; }
/* With a dark accent the browser draws the rest of the slider white. */
.bj.dark { --sim-accent: #74dfbc; --sim-on-accent: #092c23; }
.bj [hidden] { display: none; }
.bj-table svg { display: block; width: 100%; height: auto; }
.bj-below { display: grid; gap: 10px; padding: 10px 2px 4px; }
.bj-below > .sim-controls { margin: 0; }
.bj-below p { margin: 0; overflow-wrap: anywhere; }
/* Room for the longest of what is said, so that the buttons stay under the hand. */
.bj-said { min-height: 6.4em; }
.bj-said.short { min-height: 1.45em; }
.bj-said p + p { margin-top: 4px; }
.bj-said .right, .bj-said .wrong, .bj-said .hint { border-left: 3px solid #16a34a; }
.bj-said .wrong { border-color: #d97706; }
.bj-said .hint { border-color: #3b82f6; }
.bj-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-height: 36px; }
.bj button, .bj input:not([type=range]) { box-sizing: border-box; font: inherit; color: inherit; background: none; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 8px; height: 36px; padding: 0 12px; }
.bj button { cursor: pointer; white-space: nowrap; }
.bj button:hover { background: color-mix(in srgb, currentColor 9%, transparent); }
.bj button:disabled { opacity: .4; cursor: default; background: none; }
.bj button[aria-pressed="true"] { background: color-mix(in srgb, #2563eb 18%, transparent); border-color: #2563eb; }
.bj .quiet { font-size: 13px; }
.bj .quiet button { height: 30px; padding: 0 9px; }
.bj input:not([type=range]) { width: 6.5em; }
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
.bj .play button.main { background: #0f7a5f; border-color: #0f7a5f; color: #fff; }
.bj .play input { height: 46px; }
.play .bj-said { min-height: 0; }
.play .bj-said .right, .play .bj-said .wrong, .play .bj-said .hint { padding: 8px 12px; border-radius: 0 10px 10px 0; background: color-mix(in srgb, #16a34a 12%, transparent); }
.play .bj-said .wrong { background: color-mix(in srgb, #d97706 14%, transparent); }
.play .bj-said .hint { background: color-mix(in srgb, #3b82f6 18%, transparent); }
.play .bj-said .hint strong { font-size: 16px; }
.play .quiet:empty { display: none; }
.play .quiet { padding-top: 10px; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
.bj .play .quiet button { border-radius: 20px; }
.bj .play .quiet button[aria-pressed="true"] { background: color-mix(in srgb, #0f7a5f 28%, transparent); border-color: #0f9a77; }
.bj .unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.bj-worth { display: grid; gap: 3px; margin: 10px 0; font-size: 13px; font-variant-numeric: tabular-nums; }
.bj-worth p { opacity: .75; }
.bj-worth > div { display: grid; grid-template-columns: 8.6em 1fr 3.4em; gap: 8px; align-items: center; }
.bj-worth .made { font-weight: 600; }
.bj-worth .value { text-align: right; }
.bj-worth .track { position: relative; height: 10px; }
.bj-worth .track::after { content: ""; position: absolute; left: var(--zero); top: -3px; bottom: -3px; width: 1px; background: color-mix(in srgb, currentColor 45%, transparent); }
.bj-worth i { position: absolute; top: 0; bottom: 0; min-width: 2px; border-radius: 3px; background: color-mix(in srgb, currentColor 32%, transparent); }
.bj-worth .made i { background: #d97706; }
.bj-worth .best i { background: #0f9a77; }
.bj-dialog { box-sizing: border-box; width: 100%; max-width: none; height: 100%; max-height: min(780px, 100vh); margin: 0; padding: 14px 16px; border: 0; color: CanvasText; background: Canvas; }
.bj-dialog h2 { margin: 0; flex: 1; font-size: 18px; }
.bj-chart { display: grid; gap: 10px; padding-top: 8px; font-size: 13px; }
.bj-chart p { margin: 0; }
.bj-chart .parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); align-items: start; gap: 16px; }
.bj-chart table { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 2px; text-align: center; }
.bj-chart caption { padding-bottom: 6px; text-align: left; font-weight: 600; }
.bj-chart th { font-weight: 600; padding: 0; }
.bj-chart th:first-child { width: 2.9em; white-space: nowrap; }
.bj-chart td { position: relative; height: 21px; padding: 0; }
@media (min-width: 900px) { .bj-chart td { height: 36px; } }
.bj-chart td, .bj-chart b { border-radius: 4px; background: color-mix(in srgb, var(--move) 34%, transparent); }
.bj-chart .h { --move: #16a34a; }
.bj-chart .s { --move: #94a3b8; }
.bj-chart .d, .bj-chart .ds { --move: #2563eb; }
.bj-chart .p { --move: #d97706; }
.bj-chart .here { outline: 2px solid currentColor; font-weight: 700; }
.bj-chart .missed::after { content: ""; position: absolute; top: 2px; right: 2px; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.bj-chart .legend { display: flex; flex-wrap: wrap; gap: 4px 12px; }
.bj-chart .legend b { display: inline-block; min-width: 20px; padding: 0 3px; text-align: center; font-weight: 400; }
.bj-level { padding: 10px 0 4px; font-size: 14px; }
.bj-level p { margin: 0 0 8px; }
.bj-level ol { margin: 0 0 8px; padding-left: 1.6em; }
.bj-level .plays { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 4px 16px; margin-bottom: 8px; font-variant-numeric: tabular-nums; }
.bj-bets { display: flex; align-items: center; gap: 4px; }
.bj-bets span { margin-right: 4px; opacity: .8; }
.bj .reset { margin-left: auto; }
`;
