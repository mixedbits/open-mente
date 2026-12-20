import { ICONS, type IconName } from "./icons.ts";
import { esc, n, roundedRect } from "./svg.ts";
import { measure, type Weight, widest, wrap } from "./text.ts";
import { type Hue, LEADING, SPACE, type Theme, TYPE } from "./theme.ts";
import { outlined } from "./print.ts";

/**
 * The pieces every kind of figure is painted from: the frame it sits in, its heading, a card, an arrowhead, a label
 * chip. A layout decides where things go; these decide how they look, from the theme alone.
 */

export interface TextStyle {
  size: number;
  weight?: Weight;
  fill: string;
  anchor?: "start" | "middle" | "end";
  /** Extra room between letters, in ems (captions in capitals). */
  tracking?: number;
  /** A colour to outline the letters with, so a line behind them stops short. */
  halo?: string;
}

/** One line of text with its middle at `y`. Text is set from its baseline, which sits about a third of its size lower. */
export function textAt(x: number, y: number, text: string, style: TextStyle): string {
  const weight = style.weight === undefined || style.weight === 400 ? "" : ` font-weight="${style.weight}"`;
  const anchor = style.anchor === undefined || style.anchor === "start" ? "" : ` text-anchor="${style.anchor}"`;
  const tracking = style.tracking === undefined ? "" : ` letter-spacing="${n(style.tracking * style.size)}"`;
  const baseline = y + style.size * 0.35;
  const open = `<text x="${n(x)}" y="${n(baseline)}" font-size="${n(style.size)}"${weight}${anchor}${tracking}`;
  const close = `>${esc(text)}</text>`;
  if (style.halo === undefined) return `${open} fill="${style.fill}"${close}`;
  return outlined(open, ` stroke="${style.halo}" stroke-width="5" stroke-linejoin="round"`, style.fill, close);
}

/** The width of a caption set in capitals with tracking. */
export function captionWidth(text: string, size: number, tracking: number): number {
  const upper = text.toUpperCase();
  return measure(upper, size, 600) + [...upper].length * tracking * size;
}

export interface Heading {
  svg: string;
  height: number;
  width: number;
}

/**
 * A figure's title and subtitle, set from the top-left corner `(x, y)`: the same for every kind of figure. Given a
 * `maxWidth`, each is broken over at most two lines to fit it; without one they stay on a line and the figure is
 * made as wide as they are.
 */
export function heading(theme: Theme, title: string, subtitle: string, x: number, y: number, maxWidth?: number): Heading {
  const parts: string[] = [];
  let height = 0;
  let width = 0;
  if (title !== "") {
    const lines = maxWidth === undefined ? [title] : wrap(title, maxWidth, TYPE.title, 600, 2);
    for (const line of lines) {
      parts.push(textAt(x, y + height + 10, line, { size: TYPE.title, weight: 600, fill: theme.text }));
      height += LEADING.title;
    }
    width = widest(lines, TYPE.title, 600);
  }
  if (subtitle !== "") {
    const lines = maxWidth === undefined ? [subtitle] : wrap(subtitle, maxWidth, TYPE.subtitle, 400, 2);
    for (const line of lines) {
      parts.push(textAt(x, y + height + 9, line, { size: TYPE.subtitle, fill: theme.textMuted }));
      height += LEADING.subtitle;
    }
    height += 2;
    width = Math.max(width, widest(lines, TYPE.subtitle));
  }
  if (height > 0) height += 18;
  return { svg: parts.join(""), height, width };
}

export interface Caption {
  svg: string;
  height: number;
}

/**
 * A figure's caption: a sentence or two under it, set like the subtitle and wrapped to `maxWidth`. `y` is the top of
 * its first line. The same for every kind of figure.
 */
export function caption(theme: Theme, text: string, x: number, y: number, maxWidth: number): Caption {
  if (text === "") return { svg: "", height: 0 };
  const lines = wrap(text, maxWidth, TYPE.subtitle, 400, 5);
  let svg = "";
  let height = 0;
  for (const line of lines) {
    svg += textAt(x, y + height + LEADING.subtitle / 2, line, { size: TYPE.subtitle, fill: theme.textMuted });
    height += LEADING.subtitle;
  }
  return { svg, height };
}

export interface FrameOptions {
  id: string;
  width: number;
  height: number;
  /** A faint grid of dots behind a diagram; a chart sits on a plain surface. */
  dots: boolean;
  /** Whether anything in the figure is a lifted card; an illustration has none and leaves their definitions out. */
  cards?: boolean;
  label: string;
}

/** The opening of a figure: the `svg` element, the shared definitions, and the surface everything is drawn on. */
export function openFigure(theme: Theme, options: FrameOptions): string {
  const { id, width, height } = options;
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}" ` +
      `role="img" aria-label="${esc(options.label)}" font-family='${theme.font}' ` +
      `style="font-variant-numeric:tabular-nums;max-width:100%;height:auto">`,
  );
  let defs = "";
  if (options.cards !== false) defs += cardDefs(theme, id, width, height);
  if (options.dots) {
    defs += `<pattern id="${id}-dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="9" cy="9" r="0.9" fill="${theme.dot}"/></pattern>`;
  }
  if (defs !== "") parts.push(`<defs>${defs}</defs>`);
  const frame = roundedRect(0.5, 0.5, width - 1, height - 1, SPACE.frameRadius);
  parts.push(`<path d="${frame}" fill="${theme.canvas}" stroke="${theme.groupBorder}"/>`);
  if (options.dots) parts.push(`<path d="${frame}" fill="url(#${id}-dots)"/>`);
  return parts.join("");
}

/** The group every card of a figure is drawn in: under the shadow that lifts them, or plain on paper. */
export function openCards(theme: Theme, id: string): string {
  if (theme.print === true) return "<g>";
  return `<g filter="url(#${id}-lift)">`;
}

/** The face of a card and the shadow that lifts it, defined once for every card of a figure. */
function cardDefs(theme: Theme, id: string, width: number, height: number): string {
  const parts: string[] = [];
  parts.push(
    `<linearGradient id="${id}-card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.cardTop}"/>` +
      `<stop offset="1" stop-color="${theme.cardBottom}"/></linearGradient>`,
  );
  // On paper a card is its face and its border: no shadow is asked of a converter that would drop it.
  if (theme.print === true) return parts.join("");
  // Two shadows: a tight one that grounds the card and a wide soft one that lifts it.
  parts.push(
    `<filter id="${id}-lift" x="-20" y="-20" width="${n(width + 40)}" height="${n(height + 40)}" filterUnits="userSpaceOnUse">` +
      `<feDropShadow dx="0" dy="1" stdDeviation="1" flood-color="${theme.shadow}" flood-opacity="${n(theme.shadowNear)}"/>` +
      `<feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="${theme.shadow}" flood-opacity="${n(theme.shadowFar)}"/></filter>`,
  );
  return parts.join("");
}

/** An icon from the set, drawn `size` px square with its corner at `(x, y)`. The stroke is kept 1.5 px at any size. */
export function icon(name: IconName, x: number, y: number, size: number, colour: string): string {
  const scale = size / 24;
  return (
    `<path d="${ICONS[name]}" transform="translate(${n(x)} ${n(y)}) scale(${n(scale)})" fill="none" stroke="${colour}" ` +
    `stroke-width="${n(1.5 / scale)}" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

/** A card's face: the lifted surface with a border in its role's colour. Text and icon are added by the caller. */
export function cardFace(theme: Theme, id: string, x: number, y: number, w: number, h: number, hue: Hue | undefined, r: number): string {
  const border = hue === undefined ? theme.cardBorder : hue.border;
  return `<path d="${roundedRect(x, y, w, h, r)}" fill="url(#${id}-card)" stroke="${border}" stroke-width="1.25"/>`;
}

/** A filled arrowhead with its tip at `(x, y)`, pointing along `angle` (radians). The back is notched, which reads lighter. */
export function arrowHead(x: number, y: number, angle: number, colour: string): string {
  const length = 8;
  const half = 3.6;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const at = (along: number, across: number): string => `${n(x + along * cos - across * sin)} ${n(y + along * sin + across * cos)}`;
  return (
    `<path d="M${at(0, 0)}L${at(-length, -half)}L${at(-length + 2, 0)}L${at(-length, half)}z" fill="${colour}" stroke="${colour}" ` +
    `stroke-width="1" stroke-linejoin="round"/>`
  );
}

/** An open arrowhead (two strokes), for a message that does not wait or a reply. */
export function openHead(x: number, y: number, angle: number, colour: string): string {
  const length = 7.5;
  const half = 3.8;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const at = (along: number, across: number): string => `${n(x + along * cos - across * sin)} ${n(y + along * sin + across * cos)}`;
  return (
    `<path d="M${at(-length, -half)}L${at(0, 0)}L${at(-length, half)}" fill="none" stroke="${colour}" stroke-width="1.5" ` +
    `stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

export const CHIP = { padX: 6, height: 18 } as const;

export function chipWidth(text: string): number {
  return measure(text, TYPE.edge, 500) + 2 * CHIP.padX;
}

/** An edge's label: small text on a pad of the surface's colour, so the line under it stops short of the letters. */
export function chip(theme: Theme, cx: number, cy: number, text: string): string {
  const w = chipWidth(text);
  const pad = roundedRect(cx - w / 2, cy - CHIP.height / 2, w, CHIP.height, 6);
  return (
    `<path d="${pad}" fill="${theme.canvas}" stroke="${theme.groupBorder}" stroke-width="1"/>` +
    textAt(cx, cy, text, { size: TYPE.edge, weight: 500, fill: theme.textMuted, anchor: "middle" })
  );
}
