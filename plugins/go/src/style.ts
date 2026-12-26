/** The widest a board is drawn: the page gives a figure 560 pixels. */
export const MOST_WIDTH = 548;

export const STYLE = `
.go { font: 14px/1.45 system-ui, sans-serif; color: CanvasText; max-width: ${MOST_WIDTH}px; }
.go-board { position: relative; }
.go-board svg.go-drawn, .go-board > div:first-child svg { display: block; max-width: 100%; height: auto; }
.go-points { position: absolute; top: 0; left: 0; max-width: 100%; }
.go-points button { position: absolute; margin: 0; padding: 0; border: 0; border-radius: 50%; background: none; cursor: default; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
.go-points button:focus-visible { outline: 3px solid #2563eb; outline-offset: -2px; z-index: 1; }
.go-points button.open { cursor: pointer; }
.go-points button::after { content: ""; position: absolute; inset: 6%; border-radius: 50%; pointer-events: none; }
@media (hover: hover) {
  .go-points.black button.open:hover::after { background: rgb(15 23 42 / .5); }
  .go-points.white button.open:hover::after { background: rgb(255 255 255 / .65); }
}
.go-points.black button.open:focus-visible::after { background: rgb(15 23 42 / .5); }
.go-points.white button.open:focus-visible::after { background: rgb(255 255 255 / .65); }
.go-points button.liberty::after { inset: 32%; background: #16a34a; }
.go-points button.chain::after { inset: 2%; border: 3px solid #16a34a; }
.go-points button.pointed::after { inset: -2%; border: 4px solid #f59e0b; animation: go-point .5s ease-out; }
.go-points button.dead::after { inset: 18%; border-radius: 0; background: linear-gradient(45deg, transparent 42%, #dc2626 42% 58%, transparent 58%), linear-gradient(-45deg, transparent 42%, #dc2626 42% 58%, transparent 58%); }
@keyframes go-point { from { transform: scale(1.8); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .go-points button.pointed::after { animation: none; } }
.go-below, .go-talk { box-sizing: border-box; display: grid; gap: 8px; align-content: start; padding: 10px 2px 4px; }
.go-below p, .go-talk p { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.go-say { font-size: 15px; min-height: 1.45em; }
.go-state { font-size: 15px; font-weight: 600; }
.go-hint { opacity: .75; }
.go-right, .go-wrong { font-size: 15px; padding: 8px 12px; border-left: 3px solid #16a34a; }
.go-wrong { border-color: #dc2626; }
.go-talk { padding: 4px 0 4px 12px; border-left: 3px solid #f59e0b; }
.go [hidden] { display: none; }
.go-seek { display: block; box-sizing: border-box; width: calc(100% - 4px); height: 24px; margin: 8px 2px 0; accent-color: #2563eb; cursor: pointer; }
.go-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.go-bar > .gap { flex: 1; }
.go-bar > .count { min-width: 3.4em; text-align: center; opacity: .75; font-size: 13px; font-variant-numeric: tabular-nums; }
.go-bar button { box-sizing: border-box; height: 32px; display: inline-flex; align-items: center; justify-content: center; font: inherit; color: inherit; background: none; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 8px; padding: 0 11px; cursor: pointer; white-space: nowrap; }
.go-bar button.icon { width: 32px; padding: 0; }
.go-bar button:hover { background: color-mix(in srgb, currentColor 9%, transparent); }
.go-bar button[aria-disabled="true"] { opacity: .35; cursor: default; background: none; }
.go-bar button.go-start { background: #2563eb; border-color: #2563eb; color: #fff; }
.go-bar svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.go-choices { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 0; padding: 0; border: 0; }
.go-choices legend { float: left; padding: 0; margin-right: 14px; min-width: 6.5em; opacity: .75; }
.go-row { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: center; }
.go-row label:first-child { min-width: 6.5em; opacity: .75; }
.go-row select { font: inherit; color: inherit; background: transparent; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 8px; padding: 3px 8px; }
.go-row select option { color: CanvasText; background: Canvas; }
.go-level { display: grid; gap: 4px; max-width: 420px; }
.go-level > div { display: flex; flex-wrap: nowrap; gap: 8px; align-items: center; }
.go-level input { flex: 1; min-width: 0; accent-color: #2563eb; }
/* Above the slider, not beside it: words of another length would make it wider or narrower under the hand. */
.go-level output { font-weight: 600; }
@media (max-width: 420px) { .go-level > div:first-child { display: grid; gap: 0; } }
.go-games { padding: 14px 2px 4px; }
.go-games h2 { font-size: 15px; margin: 0 0 6px; }
.go-games ul { list-style: none; margin: 0; padding: 0; max-height: 420px; overflow-y: auto; }
.go-games li { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 0; border-top: 1px solid color-mix(in srgb, currentColor 13%, transparent); }
.go-games li > div:first-child { flex: 1 1 150px; min-width: 0; }
.go-games li small { display: block; opacity: .7; font-size: 12.5px; }
.go-games .won { color: light-dark(#15803d, #4ade80); }
.go-games .lost { color: light-dark(#b91c1c, #f87171); }
`;
