import { caption, heading, openFigure, textAt } from "../paint.ts";
import type { Report } from "../report.ts";
import { n } from "../svg.ts";
import { measure, wrap } from "../text.ts";
import { LEADING, READABLE, SPACE, type Theme, TYPE } from "../theme.ts";

/**
 * A figure's steps as a still: one lettered panel for each, (a), (b), …, with the step's caption over it, in a grid.
 * For print, a PDF, or anywhere a figure cannot be played. Each panel is the whole figure drawn as it stands after
 * that step, so nothing moves between panels but what the step changed.
 */

export interface PanelPicture {
  svg: string;
  width: number;
  height: number;
  caption: string;
}

const GAP = 22;
const ROW_GAP = 22;
const HEAD_GAP = 8;
const CAPTION_GAP = 16;
/** Narrower than this a panel is too small to read: fewer are put in a row. */
const LEAST_PANEL = 250;

function columnsFor(count: number, inner: number): number {
  let columns = count <= 4 ? 2 : 3;
  if (count === 1) columns = 1;
  while (columns > 1 && (inner - GAP * (columns - 1)) / columns < LEAST_PANEL) columns -= 1;
  return columns;
}

function tagOf(index: number): string {
  return `(${String.fromCharCode(97 + (index % 26))})`;
}

/** The picture's own `svg` element opened again as one nested at `(x, y)`, `width` wide. */
function nested(picture: PanelPicture, x: number, y: number, width: number): string {
  const height = (picture.height * width) / picture.width;
  const body = picture.svg.slice(picture.svg.indexOf(">") + 1);
  return `<svg x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(picture.width)} ${n(picture.height)}">${body}`;
}

export function renderStepPanels(
  theme: Theme,
  id: string,
  maxWidth: number,
  titles: { title: string; subtitle: string; caption: string },
  count: number,
  pictureAt: (step: number, width: number) => PanelPicture,
  report: Report,
): { svg: string; width: number; height: number } {
  const width = Math.max(280, Math.round(maxWidth));
  const inner = width - 2 * SPACE.margin;
  const columns = columnsFor(count, inner);
  const cell = (inner - GAP * (columns - 1)) / columns;
  const head = heading(theme, titles.title, titles.subtitle, SPACE.margin, SPACE.margin, inner);
  let body = head.svg;
  let y = SPACE.margin + head.height;
  let smallest = 1;

  for (let first = 0; first < count; first += columns) {
    const row: { picture: PanelPicture; lines: string[]; x: number }[] = [];
    for (let column = 0; column < columns && first + column < count; column++) {
      const picture = pictureAt(first + column, Math.floor(cell));
      const tag = tagOf(first + column);
      const tagWidth = measure(`${tag} `, TYPE.subtitle, 600);
      const lines = picture.caption === "" ? [""] : wrap(picture.caption, cell - tagWidth, TYPE.subtitle, 400, 3);
      row.push({ picture, lines, x: SPACE.margin + column * (cell + GAP) });
    }
    const headLines = Math.max(...row.map((entry) => entry.lines.length));
    const top = y + headLines * LEADING.subtitle + HEAD_GAP;
    let rowHeight = 0;
    row.forEach((entry, column) => {
      const tag = tagOf(first + column);
      const tagWidth = measure(`${tag} `, TYPE.subtitle, 600);
      body += textAt(entry.x, y + LEADING.subtitle / 2, tag, { size: TYPE.subtitle, weight: 600, fill: theme.text });
      entry.lines.forEach((line, k) => {
        body += textAt(entry.x + tagWidth, y + LEADING.subtitle / 2 + k * LEADING.subtitle, line, { size: TYPE.subtitle, fill: theme.textMuted });
      });
      const shown = Math.min(cell, entry.picture.width);
      smallest = Math.min(smallest, shown / entry.picture.width);
      body += nested(entry.picture, entry.x + (cell - shown) / 2, top, shown);
      rowHeight = Math.max(rowHeight, (entry.picture.height * shown) / entry.picture.width);
    });
    y = top + rowHeight + ROW_GAP;
  }
  y -= ROW_GAP;
  if (TYPE.node * smallest < READABLE) {
    const size = Math.round(TYPE.node * smallest * 10) / 10;
    report.note("steps as panels", `each panel is ${Math.round(cell)} px wide and its text ${size} px (under ${READABLE} px): use fewer nodes or shorter labels`);
  }
  const foot = caption(theme, titles.caption, SPACE.margin, y + CAPTION_GAP, inner);
  body += foot.svg;
  if (foot.height > 0) y += CAPTION_GAP + foot.height;
  const height = Math.ceil(y + SPACE.margin);
  const opening = openFigure(theme, { id, width, height, dots: false, cards: false, label: titles.title || "figure in steps" });
  return { svg: `${opening}${body}</svg>`, width, height };
}
