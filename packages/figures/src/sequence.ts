import { CAPTION_GAP, type Rendered, roleOf } from "./diagram.ts";
import { type LineMark, mark, markLine } from "./motion/marks.ts";
import { arrowHead, caption, cardFace, heading, icon, openFigure, openHead, textAt } from "./paint.ts";
import { quoted, type Report } from "./report.ts";
import type { SequenceSpec, SequenceStep } from "./spec.ts";
import { n, roundedRect } from "./svg.ts";
import { measure, widest, wrap } from "./text.ts";
import { SPACE, type Theme, TYPE } from "./theme.ts";

/**
 * Sequence diagrams: participants across the top (and again at the foot), time running down. Columns are spaced by
 * the widest message between them; a participant is shown active from a call it receives until it replies.
 *
 * A diagram too wide for the width it is shown at is made narrower before it is left to be shrunk: names go on two
 * lines, the lanes share out the room there is, and each message's label is wrapped to the lanes it runs between.
 */

const CARD = { height: 40, tall: 52, badge: 24, pad: 9, gap: 8, right: 14, line: 15 } as const;
const LABEL_SIZE = 11.5;
/** Between the lines of a message's label when it is wrapped. */
const LABEL_LINE = 14;
/** The line of smaller text a message may carry under its label, and the room it takes below the message's line. */
const UNDER_SIZE = 10.5;
const UNDER_ROOM = 14;
const LABEL_LINES = 3;
const ROW = 40;
const SELF_ROW = 54;
const BAR = 8;
const NOTE = { pad: 10, line: 15, max: 220 } as const;
/** Room a message keeps beyond its label: the arrowhead, the activation bars, a little air. */
const LABEL_ROOM = 44;
/** The same for a message to oneself, whose label sits right of a loop. */
const SELF_ROOM = 74;
/** The least room a wrapped label is given, and the room of one that hangs off the last lane. */
const LABEL_MIN = 64;
const LABEL_HANGING = 120;
/** The widest line of a participant's name when names are wrapped to make the diagram narrower. */
const NAME_NARROW = 84;
const NAME_WIDEST = 150;

interface Lane {
  x: number;
  w: number;
}

interface Bar {
  /** The step whose message opened it. */
  opener: number;
  lane: number;
  from: number;
  to: number;
  depth: number;
}

/** How the diagram is set out: each participant's name and card, the room between lanes, each step's label lines. */
interface Plan {
  names: string[][];
  widths: number[];
  cardHeight: number;
  gaps: number[];
  /** For each step, its label as lines; empty for a note. */
  labels: string[][];
  /** For each step, the line of smaller text under a message's label; empty where it has none. */
  under: string[];
}

function cardWidth(lines: readonly string[]): number {
  return Math.ceil(CARD.pad + CARD.badge + CARD.gap + widest(lines, TYPE.node, 600) + CARD.right);
}

/** The least room between each pair of neighbouring lanes: what their cards need. */
function cardGaps(widths: readonly number[]): number[] {
  const gaps: number[] = [];
  for (let k = 0; k + 1 < widths.length; k++) gaps.push(Math.max(96, (widths[k]! + widths[k + 1]!) / 2 + 24));
  return gaps;
}

function labelWidth(label: string): number {
  return measure(label, LABEL_SIZE, 500);
}

/** The width of the widest word of `text`: the narrowest it can be wrapped to without cutting a word. */
function widestWord(text: string, size: number, weight: 500 | 600): number {
  let most = 0;
  for (const word of text.split(" ")) most = Math.max(most, measure(word, size, weight));
  return most;
}

function widestLabelWord(label: string): number {
  return widestWord(label, LABEL_SIZE, 500);
}

/**
 * The room each pair of neighbouring lanes needs: for their cards, and for every message that runs between them,
 * `textWidth` saying how wide a message's label has to be.
 */
function laneGaps(spec: SequenceSpec, widths: readonly number[], textWidth: (label: string) => number, underWidth: (note: string) => number = noRoom): number[] {
  const gaps = cardGaps(widths);
  for (const step of spec.steps) {
    if (step.type !== "message") continue;
    const need = Math.max(textWidth(step.label), underWidth(step.note)) + LABEL_ROOM;
    if (step.from === step.to) {
      // A message to oneself loops out to the right of its lane.
      if (step.from < gaps.length) gaps[step.from] = Math.max(gaps[step.from]!, need + 30);
      continue;
    }
    const low = Math.min(step.from, step.to);
    const high = Math.max(step.from, step.to);
    let have = 0;
    for (let k = low; k < high; k++) have += gaps[k]!;
    if (have >= need) continue;
    for (let k = low; k < high; k++) gaps[k] = gaps[k]! + (need - have) / (high - low);
  }
  return gaps;
}

/** The smaller text under a label is one line and is not wrapped: where room is short it asks for none, and is cut. */
function noRoom(): number {
  return 0;
}

function underTextWidth(note: string): number {
  if (note === "") return 0;
  return measure(note, UNDER_SIZE) + 2;
}

/** For each step, the line of smaller text under a message's label, cut to the room between its lanes. */
function underLines(spec: SequenceSpec, gaps: readonly number[], report: Report): string[] {
  return spec.steps.map((step) => {
    if (step.type !== "message" || step.note === "") return "";
    const line = wrap(step.note, labelRoom(step, gaps), UNDER_SIZE, 400, 1)[0] ?? "";
    if (line !== step.note) report.must(`message "${quoted(step.label)}"`, "its note is too long for the room between its lanes and was cut; shorten it");
    return line;
  });
}

function sum(values: readonly number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/** The width of the lanes and their cards, margins included; what hangs right of the last lane is not counted. */
function lanesWidth(widths: readonly number[], gaps: readonly number[]): number {
  const first = widths[0] ?? 0;
  const last = widths[widths.length - 1] ?? 0;
  return 2 * SPACE.margin + first / 2 + sum(gaps) + last / 2;
}

/** The room a message's label has between the lanes it joins. */
function labelRoom(step: Extract<SequenceStep, { type: "message" }>, gaps: readonly number[]): number {
  if (step.from === step.to) {
    const gap = gaps[step.from];
    if (gap === undefined) return LABEL_HANGING;
    return Math.max(LABEL_MIN, gap - SELF_ROOM);
  }
  let span = 0;
  for (let k = Math.min(step.from, step.to); k < Math.max(step.from, step.to); k++) span += gaps[k]!;
  return Math.max(LABEL_MIN, span - LABEL_ROOM);
}

/**
 * Sets the diagram out for `maxWidth`. As wide as its names and labels ask when that fits; otherwise with names on
 * two lines, the lanes sharing the room in proportion to what their messages ask for, and labels wrapped to fit.
 */
function planFor(spec: SequenceSpec, maxWidth: number, report: Report): Plan {
  const wholeNames = spec.participants.map((p) => [p.label]);
  const wholeWidths = wholeNames.map(cardWidth);
  const wholeGaps = laneGaps(spec, wholeWidths, labelWidth, underTextWidth);
  const oneLine = spec.steps.map((step) => (step.type === "message" ? [step.label] : []));
  if (lanesWidth(wholeWidths, wholeGaps) <= maxWidth) {
    return { names: wholeNames, widths: wholeWidths, cardHeight: CARD.height, gaps: wholeGaps, labels: oneLine, under: underLines(spec, wholeGaps, report) };
  }
  const names = spec.participants.map((p) => {
    // A name's longest word sets how narrow it can go.
    const room = Math.max(NAME_NARROW, Math.min(NAME_WIDEST, Math.ceil(widestWord(p.label, TYPE.node, 600))));
    return wrap(p.label, room, TYPE.node, 600, 2);
  });
  const widths = names.map(cardWidth);
  const cardHeight = names.some((lines) => lines.length > 1) ? CARD.tall : CARD.height;
  for (let k = 0; k < names.length; k++) {
    const who = spec.participants[k]!;
    if (names[k]!.join(" ") !== who.label) report.must(`participant "${quoted(who.id)}"`, "its name is too long for two lines and was cut; shorten it");
  }
  const asked = laneGaps(spec, widths, labelWidth, underTextWidth);
  // Wrapped, a label is still as wide as its longest word.
  const least = laneGaps(spec, widths, widestLabelWord);
  const spare = maxWidth - lanesWidth(widths, least);
  const wanted = sum(asked) - sum(least);
  // The share of what each gap asks for beyond its cards that the room allows.
  let share = 1;
  if (wanted > 0) share = Math.max(0, Math.min(1, spare / wanted));
  const gaps = least.map((gap, k) => gap + (asked[k]! - gap) * share);
  const labels = spec.steps.map((step) => {
    if (step.type !== "message") return [];
    const lines = wrap(step.label, labelRoom(step, gaps), LABEL_SIZE, 500, LABEL_LINES);
    if (lines.join(" ") !== step.label) report.must(`message "${quoted(step.label)}"`, `is too long for ${LABEL_LINES} lines between its lanes and was cut; shorten it`);
    return lines;
  });
  const under = underLines(spec, gaps, report);
  return { names, widths, cardHeight, gaps, labels, under };
}

function noteLines(text: string): string[] {
  return wrap(text, NOTE.max, LABEL_SIZE, 400, 3);
}

/** How much taller a step is for the lines of its label beyond the first. */
function extraLines(lines: readonly string[]): number {
  return Math.max(0, lines.length - 1) * LABEL_LINE;
}

function stepHeight(step: SequenceStep, lines: readonly string[]): number {
  if (step.type === "note") return noteLines(step.text).length * NOTE.line + 2 * NOTE.pad + 16;
  const under = step.note === "" ? 0 : UNDER_ROOM;
  if (step.from === step.to) return SELF_ROW + extraLines(lines) + under;
  return ROW + extraLines(lines) + under;
}

/** How far below the top of its step a message's line is drawn: its label's extra lines stand above it. */
function lineDrop(step: SequenceStep, lines: readonly string[]): number {
  if (step.type === "note") return 0;
  if (step.from === step.to) return extraLines(lines) / 2;
  return extraLines(lines);
}

function paintCard(theme: Theme, id: string, lines: readonly string[], label: string, kind: string, cx: number, y: number, w: number, h: number): string {
  const role = roleOf(kind, label);
  const hue = theme.hues[role.hue];
  const x = cx - w / 2;
  const badgeY = y + (h - CARD.badge) / 2;
  const textX = x + CARD.pad + CARD.badge + CARD.gap;
  const top = y + h / 2 - ((lines.length - 1) * CARD.line) / 2;
  let text = "";
  for (let k = 0; k < lines.length; k++) {
    text += textAt(textX, top + k * CARD.line, lines[k] ?? "", { size: TYPE.node, weight: 600, fill: theme.text });
  }
  return (
    cardFace(theme, id, x, y, w, h, hue, 10) +
    `<path d="${roundedRect(x + CARD.pad, badgeY, CARD.badge, CARD.badge, 7)}" fill="${hue.tint}"/>` +
    icon(role.icon, x + CARD.pad + 4, badgeY + 4, 16, hue.ink) +
    text
  );
}

export function renderSequence(spec: SequenceSpec, theme: Theme, id: string, maxWidth: number, report: Report): Rendered {
  const plan = planFor(spec, maxWidth, report);
  const { widths, gaps, cardHeight } = plan;
  const head = heading(theme, spec.title, spec.subtitle, SPACE.margin, SPACE.margin);

  const lanes: Lane[] = [];
  let x = SPACE.margin + (widths[0] ?? 0) / 2;
  for (let k = 0; k < widths.length; k++) {
    lanes.push({ x, w: widths[k]! });
    x += gaps[k] ?? 0;
  }
  const lastLane = lanes[lanes.length - 1]!;
  let right = lastLane.x + lastLane.w / 2;
  // Room past the last lane for what hangs to its right: a loop to itself and its label, or a note.
  for (let k = 0; k < spec.steps.length; k++) {
    const step = spec.steps[k]!;
    if (step.type === "message" && step.from === step.to && step.from === lanes.length - 1) {
      right = Math.max(right, lastLane.x + LABEL_ROOM + widest(plan.labels[k]!, LABEL_SIZE, 500));
    }
    if (step.type === "note") {
      const noteWidth = widest(noteLines(step.text), LABEL_SIZE) + 2 * NOTE.pad;
      const centre = noteCentre(step.over, lanes);
      right = Math.max(right, centre + noteWidth / 2);
    }
  }
  const width = Math.max(right, SPACE.margin + head.width) + SPACE.margin;

  const top = SPACE.margin + head.height;
  const firstRow = top + cardHeight + 34;
  const rows: number[] = [];
  let cursor = firstRow;
  for (let k = 0; k < spec.steps.length; k++) {
    const step = spec.steps[k]!;
    const lines = plan.labels[k]!;
    rows.push(cursor + lineDrop(step, lines));
    cursor += stepHeight(step, lines);
  }
  const foot = cursor - 10;
  const under = caption(theme, spec.caption, SPACE.margin, foot + cardHeight + CAPTION_GAP, width - 2 * SPACE.margin);
  let height = foot + cardHeight + SPACE.margin;
  if (under.height > 0) height += CAPTION_GAP + under.height;

  // Who is active when: a call opens a bar on its target, the target's reply closes it.
  const open: { from: number; depth: number; opener: number }[][] = lanes.map(() => []);
  const bars: Bar[] = [];
  const messages: string[] = [];
  for (let k = 0; k < spec.steps.length; k++) {
    const step = spec.steps[k]!;
    const y = rows[k]!;
    if (step.type === "note") {
      messages.push(mark(`m${k}`, paintNote(theme, step.text, noteCentre(step.over, lanes), y - 14), { reveal: "rise" }));
      continue;
    }
    if (step.kind === "sync" && step.from !== step.to) open[step.to]!.push({ from: y, depth: open[step.to]!.length, opener: k });
    const fromX = lanes[step.from]!.x + edgeOffset(open[step.from]!.length, step.to >= step.from);
    const toX = lanes[step.to]!.x + edgeOffset(open[step.to]!.length, step.from > step.to);
    const painted = paintMessage(theme, step, plan.labels[k]!, plan.under[k] ?? "", fromX, toX, y);
    messages.push(markLine(`m${k}`, painted.line, painted.guide));
    messages.push(mark(`m${k}~t`, painted.label, { parent: `m${k}`, when: "after" }));
    if (step.kind === "reply") {
      const bar = open[step.from]!.pop();
      if (bar !== undefined) bars.push({ opener: bar.opener, lane: step.from, from: bar.from, to: y, depth: bar.depth });
    }
  }
  for (let lane = 0; lane < open.length; lane++) {
    for (const bar of open[lane]!) bars.push({ opener: bar.opener, lane, from: bar.from, to: foot - 22, depth: bar.depth });
  }

  const parts: string[] = [];
  parts.push(openFigure(theme, { id, width, height, dots: false, label: spec.title || "sequence diagram" }));
  parts.push(head.svg);
  parts.push(under.svg);
  lanes.forEach((lane, k) => {
    parts.push(mark(`q${k}`, `<path d="M${n(lane.x)} ${n(top + cardHeight)}V${n(foot)}" stroke="${theme.cardBorder}" stroke-width="1.25"/>`));
  });
  bars.sort((p, q) => p.depth - q.depth);
  for (const bar of bars) {
    const lane = lanes[bar.lane]!;
    const hue = theme.hues[roleOf(spec.participants[bar.lane]!.kind, spec.participants[bar.lane]!.label).hue];
    const barX = lane.x - BAR / 2 + bar.depth * 5;
    const outline = roundedRect(barX, bar.from - 5, BAR, Math.max(14, bar.to - bar.from + 10), 3);
    const barSvg = `<path d="${outline}" fill="${hue.tint}" stroke="${hue.border}" stroke-width="1"/>`;
    parts.push(mark(`b${bar.opener}`, barSvg, { parent: `m${bar.opener}`, when: "after" }));
  }
  parts.push(messages.join(""));
  parts.push(`<g filter="url(#${id}-lift)">`);
  for (let k = 0; k < lanes.length; k++) {
    const who = spec.participants[k]!;
    parts.push(mark(`q${k}`, paintCard(theme, id, plan.names[k]!, who.label, who.kind, lanes[k]!.x, top, lanes[k]!.w, cardHeight)));
    parts.push(mark(`q${k}`, paintCard(theme, id, plan.names[k]!, who.label, who.kind, lanes[k]!.x, foot, lanes[k]!.w, cardHeight)));
  }
  parts.push("</g></svg>");
  return { svg: parts.join(""), width, height };
}

/** Where a message meets a lane: at its line, or at the side of its activation bar that faces the other end. */
function edgeOffset(active: number, facesRight: boolean): number {
  if (active === 0) return 0;
  const outer = BAR / 2 + (active - 1) * 5;
  return facesRight ? outer : -BAR / 2;
}

function noteCentre(over: number[], lanes: Lane[]): number {
  if (over.length === 0) return lanes[0]?.x ?? 0;
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const at of over) {
    low = Math.min(low, lanes[at]?.x ?? 0);
    high = Math.max(high, lanes[at]?.x ?? 0);
  }
  return (low + high) / 2;
}

function paintNote(theme: Theme, text: string, cx: number, y: number): string {
  const lines = noteLines(text);
  const w = widest(lines, LABEL_SIZE) + 2 * NOTE.pad;
  const h = lines.length * NOTE.line + 2 * NOTE.pad - 4;
  const hue = theme.hues.amber;
  let out = `<path d="${roundedRect(cx - w / 2, y, w, h, 7)}" fill="${hue.tint}" stroke="${hue.border}" stroke-width="1"/>`;
  const ink = theme.name === "dark" ? hue.ink : theme.text;
  for (let k = 0; k < lines.length; k++) {
    out += textAt(cx, y + NOTE.pad + 5 + k * NOTE.line, lines[k] ?? "", { size: LABEL_SIZE, fill: ink, anchor: "middle" });
  }
  return out;
}

type Message = Extract<SequenceStep, { type: "message" }>;

/** A label's lines, the last at `y` and the others above it. */
function linesEndingAt(lines: readonly string[], x: number, y: number, style: Parameters<typeof textAt>[3]): string {
  let out = "";
  for (let k = 0; k < lines.length; k++) {
    out += textAt(x, y - (lines.length - 1 - k) * LABEL_LINE, lines[k] ?? "", style);
  }
  return out;
}

/** The smaller text under a message's label: nothing where it has none. */
function underText(text: string, x: number, y: number, style: Parameters<typeof textAt>[3]): string {
  if (text === "") return "";
  return textAt(x, y, text, style);
}

/** A message as painted: its line and head, its label, and the line as something to draw in or run along. */
interface PaintedMessage {
  line: string;
  label: string;
  guide: LineMark;
}

const MESSAGE_COVER = 16;

function paintMessage(theme: Theme, step: Message, lines: readonly string[], under: string, fromX: number, toX: number, y: number): PaintedMessage {
  const colour = theme.textMuted;
  const small = { size: UNDER_SIZE, fill: theme.textMuted, halo: theme.canvas };
  const dash = step.kind === "reply" ? ' stroke-dasharray="5 4"' : "";
  const label = { size: LABEL_SIZE, weight: 500 as const, fill: theme.text, halo: theme.canvas };
  if (step.from === step.to) {
    // Out to the right, down a little, and back: the label sits beside the loop, centred on it.
    const reach = 30;
    const drop = 22;
    const path = `M${n(fromX)} ${n(y)}H${n(fromX + reach - 8)}a8 8 0 0 1 8 8v${n(drop - 16)}a8 8 0 0 1 -8 8H${n(fromX + 7)}`;
    const lastLine = y + drop / 2 + extraLines(lines) / 2;
    return {
      line: `<path d="${path}" fill="none" stroke="${colour}" stroke-width="1.5"${dash}/>` + arrowHead(fromX + 1, y + drop, Math.PI, colour),
      label: linesEndingAt(lines, fromX + reach + 8, lastLine, label) + underText(under, fromX + reach + 8, lastLine + LABEL_LINE, small),
      guide: { d: path, length: 2 * reach + drop - 14, cover: MESSAGE_COVER, box: { x: fromX, y, w: reach, h: drop } },
    };
  }
  const sign = toX > fromX ? 1 : -1;
  const angle = sign > 0 ? 0 : Math.PI;
  const tip = toX - sign * 1.5;
  let head = openHead(tip, y, angle, colour);
  let end = tip;
  if (step.kind === "sync") {
    head = arrowHead(tip, y, angle, colour);
    end = tip - sign * 6;
  }
  return {
    line: `<path d="M${n(fromX)} ${n(y)}H${n(end)}" fill="none" stroke="${colour}" stroke-width="1.5"${dash}/>` + head,
    label: linesEndingAt(lines, (fromX + toX) / 2, y - 10, { ...label, anchor: "middle" }) + underText(under, (fromX + toX) / 2, y + 13, { ...small, anchor: "middle" }),
    guide: { d: `M${n(fromX)} ${n(y)}H${n(toX)}`, length: Math.abs(toX - fromX), cover: MESSAGE_COVER, box: { x: Math.min(fromX, toX), y, w: Math.abs(toX - fromX), h: 0 } },
  };
}
