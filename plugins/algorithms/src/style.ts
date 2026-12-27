import { controlStyles } from "@openmente/simulation-sdk/controls";
import { codeStyle } from "./highlight.ts";
import { colors } from "./theme.ts";

export function style(dark: boolean): string {
  const c = colors(dark);
  return `
  main{--sim-accent:${c.litEdge};--sim-on-accent:${c.onAccent};
    box-sizing:border-box;width:100%;max-width:920px;margin:auto;padding:14px;border:1px solid ${c.line};border-radius:14px;
    background:${c.surface};color:${c.text};color-scheme:${dark ? "dark" : "light"};
    font:14px/1.5 ui-sans-serif,system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:12px 16px;align-items:flex-start}
  main [hidden]{display:none}
  header{flex:1 1 100%;display:flex;flex-wrap:wrap;align-items:center;align-content:flex-start;justify-content:space-between;gap:6px 12px}
  h1{font-size:15px;font-weight:650;line-height:1.4;margin:0}
  .chips{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none;font-size:12px;font-variant-numeric:tabular-nums}
  .chips>*{border:1px solid ${c.line};border-radius:20px;padding:1px 9px;color:${c.muted}}
  .chips b{color:${c.text};font-weight:650}
  .todo{margin-bottom:10px}
  .todo [aria-current]{background:${c.lit};border-color:${c.litEdge};color:${c.text}}
  .run{flex:1 1 320px;min-width:0}
  .bar{flex:1 1 100%;min-width:0;display:flex;flex-wrap:wrap;gap:8px}
  .bar button,.bar select{font:inherit;font-size:13px;font-weight:600;color:inherit;min-height:34px;border-radius:9px;cursor:pointer}
  .bar>button,.bar select{border:1px solid ${c.line};background:${c.surface};padding:0 10px;min-width:0;max-width:100%}
  .bar select{flex:0 1 auto;width:auto;max-width:min(100%,24em)}
  .modes{display:flex;padding:2px;border-radius:10px;background:${c.stage};border:1px solid ${c.line}}
  .modes button{min-height:28px;padding:0 12px;border:0;border-radius:8px;background:none;color:${c.muted}}
  @media (forced-colors:active){.modes [aria-pressed=true]{outline:2px solid Highlight;outline-offset:-2px}}
  .modes [aria-pressed=true]{background:${c.surface};color:${c.text};box-shadow:0 0 0 1px ${c.line}}
  .stage{background:${c.stage};border:1px solid ${c.line};border-radius:10px;padding:10px}
  .stage>div{position:relative}
  svg{display:block;width:100%;height:auto}
  .stage button{position:absolute;box-sizing:border-box;margin:0;padding:0;border:2px solid transparent;border-radius:7px;background:none;cursor:pointer}
  .stage button:enabled:hover{border-color:${c.litEdge};background:color-mix(in srgb,${c.litBar} 18%,transparent)}
  .stage button:disabled{border-color:${c.bad};border-style:dashed;cursor:default}
  button:focus-visible,select:focus-visible{outline:2px solid ${c.accent};outline-offset:2px}
  .say{margin:12px 2px 10px}
  .turn{border-top:1px solid ${c.line};padding-top:10px}
  .turn p{margin:0 2px}
  .ask{font-weight:650;outline:none}
  .turn .options{justify-content:flex-start;align-content:flex-start;margin:8px 0}
  .options .quiet{border-color:transparent;color:${c.muted}}
  .tray{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
  .tray button{box-sizing:border-box;min-width:46px;min-height:38px;padding:0 10px;border:1px solid ${c.edge};border-radius:9px;background:${c.tile};color:inherit;font:inherit;font-weight:650;cursor:pointer}
  .tray button:hover{border-color:${c.litEdge}}
  .tray [aria-pressed=true]{border-style:dashed;background:none;color:${c.muted}}
  .turn .given{display:flex;flex-wrap:wrap;align-items:center;gap:5px;box-sizing:border-box;margin:6px 0 0;padding:7px 9px;border:1px solid ${c.line};border-radius:9px;background:${c.stage};color:${c.muted}}
  .given b{min-width:18px;padding:3px 7px;border:1px solid ${c.litEdge};border-radius:6px;background:${c.lit};color:${c.text};font-weight:650;text-align:center}
  .number{display:flex;align-items:center;gap:10px;font-weight:650}
  .number input{width:6em;min-height:36px;box-sizing:border-box;padding:0 10px;border:1px solid ${c.edge};border-radius:9px;background:${c.tile};color:inherit;font:inherit}
  .number input:focus-visible{outline:2px solid ${c.accent};outline-offset:2px}
  .turn .reply p{margin:0;padding:6px 10px;border-radius:9px;background:${c.done}}
  .turn .reply .bad{background:${c.badSoft}}
  .reply p:empty{display:none}
  .sim-controls[role=group]{margin-bottom:0}
  figure{flex:1 1 300px;min-width:0;margin:0;border:1px solid ${c.line};border-radius:10px;background:${c.stage};overflow:hidden}
  figcaption{padding:6px 12px;border-bottom:1px solid ${c.line};color:${c.muted};font-size:12px;font-weight:600}
  pre{position:relative;margin:0;padding:8px 0;max-height:520px;overflow:auto;font:12px/1.65 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  pre code{display:block;width:max-content;min-width:100%;font:inherit}
  pre code>span{display:block;padding:0 12px 0 9px;border-left:3px solid transparent;transition:background .2s}
  pre [aria-current]{background:${c.lit};border-color:${c.litEdge}}
  pre:focus-visible{outline:2px solid ${c.accent};outline-offset:-2px}
  @media (prefers-reduced-motion:reduce){pre code>span{transition:none}}
  .growth header{display:block}
  .growth header p{margin:2px 0 0;color:${c.muted};font-size:13px}
  .growth .stage{padding:6px 4px}
  .growth .stage>div{cursor:crosshair;touch-action:pan-y}
  .size{display:flex;flex-wrap:nowrap}
  .size span{flex:none;min-width:52px;font-variant-numeric:tabular-nums;font-weight:650}
  .numbers{flex:1 1 260px;min-width:0;font-size:13px}
  .numbers table{width:100%;color:inherit;font-size:inherit;border-collapse:collapse;font-variant-numeric:tabular-nums}
  .numbers th,.numbers td{padding:5px 4px;border-bottom:1px solid ${c.line};text-align:right;font-weight:400;white-space:nowrap}
  .numbers th:first-child{padding-left:0;text-align:left}
  .numbers thead th{color:${c.muted};font-size:12px}
  .numbers>table td:nth-child(3){font-weight:650}
  .key{display:flex;align-items:center;gap:6px}
  .key svg{flex:none;width:18px;height:6px}
  details{margin-top:8px}
  summary{width:max-content;padding:6px 0;color:${c.muted};font-weight:600;cursor:pointer}
  summary:focus-visible,details>div:focus-visible{outline:2px solid ${c.accent};outline-offset:2px}
  details>div{max-height:260px;overflow:auto}
  .interview .card{flex:1 1 100%;min-width:0}
  .interview p{margin:0}
  .problem{font-size:15px;max-width:62ch}
  .interview .ask{margin-top:14px}
  .interview .options{justify-content:flex-start;margin:12px 0 0}
  .interview .tray [aria-disabled=true]{cursor:default}
  .interview .tray .wrong{border-style:dashed;border-color:${c.bad};background:none;color:${c.muted}}
  .interview .tray .right{border-color:${c.doneEdge};background:${c.done}}
  .tray[inert]{opacity:.45}
  .interview .reply{padding-top:10px}
  .interview .reply p{padding:8px 11px;border-radius:9px;background:${c.done}}
  .interview .reply .plain{background:${c.stage};box-shadow:inset 0 0 0 1px ${c.line}}
  .interview .reply .bad{background:${c.badSoft}}
  .both{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:flex-start}
  .both figure{margin-top:14px}
  .fields{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin-top:8px}
  .field{display:flex;align-items:center;gap:10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:600}
  .field input{flex:1;min-width:0;min-height:38px;box-sizing:border-box;padding:0 10px;border:1px solid ${c.edge};border-radius:9px;background:${c.tile};color:inherit;font:inherit;font-weight:500}
  .field input:focus-visible{outline:2px solid ${c.accent};outline-offset:2px}
  dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:0 12px;margin:12px 0 0;font-variant-numeric:tabular-nums}
  dt{color:${c.muted}}
  dd{height:34px;margin:0;font-weight:650;white-space:nowrap;overflow:auto hidden;scrollbar-width:thin}
  dd:focus-visible{outline:2px solid ${c.accent};outline-offset:-2px}
  .ends{margin:10px 0 12px;padding:0;list-style:none}
  .ends li{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid ${c.line}}
  .ends b{flex:0 0 72px;font-weight:650;color:${c.doneEdge}}
  .ends .wrong{color:${c.muted}}
  .own .write{flex:1 1 320px;min-width:0}
  .own .options{justify-content:flex-start;margin:10px 0 4px}
  .keys{margin:0;color:${c.muted};font-size:12px}
  .own .reply p{margin:10px 0 0;padding:8px 11px;border-radius:9px;background:${c.done};overflow-wrap:anywhere}
  .own .reply .bad{background:${c.badSoft}}
  .own .reply .plain{background:${c.stage}}
  .link{padding:0;border:0;background:none;color:${c.accent};font:inherit;font-weight:650;text-decoration:underline;cursor:pointer}
  .editor{position:relative;height:320px;font:12px/1.65 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  .editor pre,.editor textarea{position:absolute;inset:0;box-sizing:border-box;width:100%;height:100%;max-height:none;margin:0;border:0;font:inherit;letter-spacing:normal;tab-size:4;white-space:pre}
  .editor pre{padding:8px 0;overflow:hidden;counter-reset:line}
  .editor code>span{position:relative;padding-left:41px;counter-increment:line}
  .editor code>span::before{content:counter(line);position:absolute;left:0;width:26px;text-align:right;color:${c.muted};opacity:.75}
  .editor textarea{padding:8px 12px 8px 44px;resize:none;overflow:auto;outline-offset:-2px;background:none;color:transparent;caret-color:${c.text}}
  .editor textarea:focus-visible{outline:2px solid ${c.accent}}
  @media (forced-colors:active){.editor pre{visibility:hidden}}
  .own .names{margin-top:10px;align-content:flex-start}
  .names li{overflow-wrap:anywhere}
  .names .new{border-color:${c.litEdge};background:${c.lit};color:${c.text}}
  .old{opacity:.5}
  .printed{margin-top:10px}
  .printed p{margin:0 0 4px;color:${c.muted};font-size:12px;font-weight:600}
  .printed pre{max-height:120px;padding:8px 11px;border:1px solid ${c.line};border-radius:9px;background:${c.stage}}
  ${codeStyle(c)}${controlStyles}
  .sim-controls .sim-play,.sim-controls .sim-play:enabled:hover{background:#f5a524}
  .sim-controls .go::before{content:none}`;
}
