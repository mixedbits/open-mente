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
  ${codeStyle(c)}${controlStyles}
  .sim-controls .sim-play,.sim-controls .sim-play:enabled:hover{background:#f5a524}`;
}
