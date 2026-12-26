/** Shared frame palette for the table, playback and range explorer. */
export function theme(dark: boolean) {
  return `
    /* ♠ ♣ ♥ ♦ in their own colors, as the app draws them in a lesson: in the dark ♠ and ♣, nearly black, keep the text's. */
    @font-face{font-family:"Card Suits";src:local("Apple Color Emoji"),local("Segoe UI Emoji"),local("Noto Color Emoji");unicode-range:U+2665,U+2666${dark ? "" : ",U+2660,U+2663"}}
    main{--sim-accent:${dark ? "#74dfbc" : "#07654f"};--sim-on-accent:${dark ? "#092c23" : "#fff"};
      --line:${dark ? "#354842" : "#dce6e1"};--soft:${dark ? "#1e3530" : "#edf6f2"};
      width:100%;max-width:560px;margin:auto;box-sizing:border-box;
      background:${dark ? "#111e1d" : "#fff"};color:${dark ? "#edf8f3" : "#16322c"};
      font:14px/1.5 "Card Suits",system-ui;font-variant-numeric:tabular-nums;color-scheme:${dark ? "dark" : "light"};
      border:1px solid var(--line);border-radius:16px;padding:0 clamp(10px,3vw,18px) 10px}
    svg{width:100%;height:auto;display:block}
    main>div:first-child{margin:0 clamp(-18px,-3vw,-10px)}
    [hidden]{display:none}
  `;
}
