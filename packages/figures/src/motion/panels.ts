import { caption, heading, openFigure, textAt } from "../paint.ts";
import type { Report } from "../report.ts";
import { n } from "../svg.ts";
import { measure, wrap } from "../text.ts";
import { LEADING, SPACE, type Theme, TYPE } from "../theme.ts";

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
/** Panels are for print, where type a little under what a screen needs still reads. */
const READABLE = 9.5;

/** The most panels in a row that are each at least `least` wide. */
function columnsFor(count: number, inner: number, least: number): number {
  let columns = count <= 4 ? 2 : 3;
  if (count === 1) columns = 1;
  while (columns > 1 && (inner - GAP * (columns - 1)) / columns < least) columns -= 1;
  return columns;
}

interface Laid {
  body: string;
  bottom: number;
  /** How much the most shrunken panel was scaled down to fit its cell. */
  smallest: number;
  cell: number;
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

/** The panels set `columns` to a row, from `top` down. */
function layPanels(theme: Theme, inner: number, columns: number, top0: number, count: number, pictureAt: (step: number, width: number) => PanelPicture): Laid {
  const cell = (inner - GAP * (columns - 1)) / columns;
  let body = "";
  let y = top0;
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
  return { body, bottom: y - ROW_GAP, smallest, cell };
}

export interface PanelOptions {
  /** The least width a panel is drawn at: below it this kind of figure changes how it is laid out. */
  leastPanel: number;
}

export function renderStepPanels(
  theme: Theme,
  id: string,
  maxWidth: number,
  titles: { title: string; subtitle: string; caption: string },
  count: number,
  pictureAt: (step: number, width: number) => PanelPicture,
  options: PanelOptions,
  report: Report,
): { svg: string; width: number; height: number } {
  const width = Math.max(280, Math.round(maxWidth));
  const inner = width - 2 * SPACE.margin;
  const head = heading(theme, titles.title, titles.subtitle, SPACE.margin, SPACE.margin, inner);
  const top = SPACE.margin + head.height;
  // Fewer panels to a row until their text can be read; one to a row is as large as they get.
  let columns = columnsFor(count, inner, options.leastPanel);
  let laid = layPanels(theme, inner, columns, top, count, pictureAt);
  while (columns > 1 && TYPE.node * laid.smallest < READABLE) {
    columns -= 1;
    laid = layPanels(theme, inner, columns, top, count, pictureAt);
  }
  if (TYPE.node * laid.smallest < READABLE) {
    const size = Math.round(TYPE.node * laid.smallest * 10) / 10;
    report.must("steps as panels", `each panel is ${Math.round(laid.cell)} px wide and its text ${size} px (under ${READABLE} px): use fewer nodes or shorter labels`);
  }
  let body = head.svg + laid.body;
  let y = laid.bottom;
  const foot = caption(theme, titles.caption, SPACE.margin, y + CAPTION_GAP, inner);
  body += foot.svg;
  if (foot.height > 0) y += CAPTION_GAP + foot.height;
  const height = Math.ceil(y + SPACE.margin);
  const opening = openFigure(theme, { id, width, height, dots: false, cards: false, label: titles.title || "figure in steps" });
  return { svg: `${opening}${body}</svg>`, width, height };
}
