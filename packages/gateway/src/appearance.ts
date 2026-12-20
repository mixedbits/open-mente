/**
 * The app's theme (light, dark or auto): saved in the config, and sent to the desktop shell as an `OPENMENTE_THEME`
 * line on stdout, which sets its window's appearance. The page's own dark styles follow the window, so nothing in them
 * changes. Outside the desktop app (tests, a browser) nothing listens, and nothing is written.
 */
export type Theme = "auto" | "light" | "dark";

/** The line the desktop shell reads. */
export const themeLine = (theme: Theme) => `OPENMENTE_THEME ${theme}\n`;

let write: ((line: string) => void) | null = null;

/** Where theme lines go: the gateway's main sets this to stdout when the desktop shell runs it. */
export function sendThemesTo(out: ((line: string) => void) | null): void {
  write = out;
}

/** Tell the desktop shell the theme (at start, and when it is changed in Settings). */
export function announceTheme(theme: Theme): void {
  write?.(themeLine(theme));
}
