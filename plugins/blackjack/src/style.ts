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
`;
