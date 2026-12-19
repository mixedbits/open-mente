import { CAPTION_GAP, type Rendered, roleOf } from "./diagram.ts";
import { arrowHead, caption, cardFace, heading, icon, openFigure, openHead, textAt } from "./paint.ts";
import type { SequenceSpec, SequenceStep } from "./spec.ts";
import { n, roundedRect } from "./svg.ts";
import { measure, widest, wrap } from "./text.ts";
import { SPACE, type Theme, TYPE } from "./theme.ts";

/**
 * Sequence diagrams: participants across the top (and again at the foot), time running down. Columns are spaced by
 * the widest message between them; a participant is shown active from a call it receives until it replies.
 */

const CARD = { height: 40, badge: 24, pad: 9, gap: 8, right: 14 } as const;
const LABEL_SIZE = 11.5;
const ROW = 40;
const SELF_ROW = 54;
const BAR = 8;
const NOTE = { pad: 10, line: 15, max: 220 } as const;

interface Lane {
  x: number;
  w: number;
}

interface Bar {
  lane: number;
  from: number;
  to: number;
  depth: number;
}

function cardWidth(label: string): number {
  return Math.ceil(CARD.pad + CARD.badge + CARD.gap + measure(label, TYPE.node, 600) + CARD.right);
}

/** The room each pair of neighbouring lanes needs: for their cards, and for every message that runs between them. */
function laneGaps(spec: SequenceSpec, widths: number[]): number[] {
  const gaps: number[] = [];
  for (let k = 0; k + 1 < widths.length; k++) gaps.push(Math.max(96, (widths[k]! + widths[k + 1]!) / 2 + 24));
  for (const step of spec.steps) {
    if (step.type !== "message") continue;
    const need = measure(step.label, LABEL_SIZE, 500) + 44;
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

function noteLines(text: string): string[] {
  return wrap(text, NOTE.max, LABEL_SIZE, 400, 3);
}

function stepHeight(step: SequenceStep): number {
  if (step.type === "note") return noteLines(step.text).length * NOTE.line + 2 * NOTE.pad + 16;
  if (step.from === step.to) return SELF_ROW;
  return ROW;
}

function paintCard(theme: Theme, id: string, label: string, kind: string, cx: number, y: number, w: number): string {
  const role = roleOf(kind, label);
  const hue = theme.hues[role.hue];
  const x = cx - w / 2;
  const badgeY = y + (CARD.height - CARD.badge) / 2;
  return (
    cardFace(theme, id, x, y, w, CARD.height, hue, 10) +
    `<path d="${roundedRect(x + CARD.pad, badgeY, CARD.badge, CARD.badge, 7)}" fill="${hue.tint}"/>` +
    icon(role.icon, x + CARD.pad + 4, badgeY + 4, 16, hue.ink) +
    textAt(x + CARD.pad + CARD.badge + CARD.gap, y + CARD.height / 2, label, { size: TYPE.node, weight: 600, fill: theme.text })
  );
}

export function renderSequence(spec: SequenceSpec, theme: Theme, id: string): Rendered {
  const widths = spec.participants.map((p) => cardWidth(p.label));
  const gaps = laneGaps(spec, widths);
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
  for (const step of spec.steps) {
    if (step.type === "message" && step.from === step.to && step.from === lanes.length - 1) {
      right = Math.max(right, lastLane.x + 44 + measure(step.label, LABEL_SIZE, 500));
    }
    if (step.type === "note") {
      const noteWidth = widest(noteLines(step.text), LABEL_SIZE) + 2 * NOTE.pad;
      const centre = noteCentre(step.over, lanes);
      right = Math.max(right, centre + noteWidth / 2);
    }
  }
  const width = Math.max(right, SPACE.margin + head.width) + SPACE.margin;

  const top = SPACE.margin + head.height;
  const firstRow = top + CARD.height + 34;
  const rows: number[] = [];
  let cursor = firstRow;
  for (const step of spec.steps) {
    rows.push(cursor);
    cursor += stepHeight(step);
  }
  const foot = cursor - 10;
  const under = caption(theme, spec.caption, SPACE.margin, foot + CARD.height + CAPTION_GAP, width - 2 * SPACE.margin);
  let height = foot + CARD.height + SPACE.margin;
  if (under.height > 0) height += CAPTION_GAP + under.height;

  // Who is active when: a call opens a bar on its target, the target's reply closes it.
  const open: { from: number; depth: number }[][] = lanes.map(() => []);
  const bars: Bar[] = [];
  const messages: string[] = [];
  for (let k = 0; k < spec.steps.length; k++) {
    const step = spec.steps[k]!;
    const y = rows[k]!;
    if (step.type === "note") {
      messages.push(paintNote(theme, step.text, noteCentre(step.over, lanes), y - 14));
      continue;
    }
    if (step.kind === "sync" && step.from !== step.to) open[step.to]!.push({ from: y, depth: open[step.to]!.length });
    const fromX = lanes[step.from]!.x + edgeOffset(open[step.from]!.length, step.to >= step.from);
    const toX = lanes[step.to]!.x + edgeOffset(open[step.to]!.length, step.from > step.to);
    messages.push(paintMessage(theme, step, fromX, toX, y));
    if (step.kind === "reply") {
      const bar = open[step.from]!.pop();
      if (bar !== undefined) bars.push({ lane: step.from, from: bar.from, to: y, depth: bar.depth });
    }
  }
  for (let lane = 0; lane < open.length; lane++) {
    for (const bar of open[lane]!) bars.push({ lane, from: bar.from, to: foot - 22, depth: bar.depth });
  }

  const parts: string[] = [];
  parts.push(openFigure(theme, { id, width, height, dots: false, label: spec.title || "sequence diagram" }));
  parts.push(head.svg);
  parts.push(under.svg);
  for (const lane of lanes) {
    parts.push(`<path d="M${n(lane.x)} ${n(top + CARD.height)}V${n(foot)}" stroke="${theme.cardBorder}" stroke-width="1.25"/>`);
  }
  bars.sort((p, q) => p.depth - q.depth);
  for (const bar of bars) {
    const lane = lanes[bar.lane]!;
    const hue = theme.hues[roleOf(spec.participants[bar.lane]!.kind, spec.participants[bar.lane]!.label).hue];
    const barX = lane.x - BAR / 2 + bar.depth * 5;
    const outline = roundedRect(barX, bar.from - 5, BAR, Math.max(14, bar.to - bar.from + 10), 3);
    parts.push(`<path d="${outline}" fill="${hue.tint}" stroke="${hue.border}" stroke-width="1"/>`);
  }
  parts.push(messages.join(""));
  parts.push(`<g filter="url(#${id}-lift)">`);
  for (let k = 0; k < lanes.length; k++) {
    const who = spec.participants[k]!;
    parts.push(paintCard(theme, id, who.label, who.kind, lanes[k]!.x, top, lanes[k]!.w));
    parts.push(paintCard(theme, id, who.label, who.kind, lanes[k]!.x, foot, lanes[k]!.w));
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

function paintMessage(theme: Theme, step: Extract<SequenceStep, { type: "message" }>, fromX: number, toX: number, y: number): string {
  const colour = theme.textMuted;
  const dash = step.kind === "reply" ? ' stroke-dasharray="5 4"' : "";
  const label = { size: LABEL_SIZE, weight: 500 as const, fill: theme.text, halo: theme.canvas };
  if (step.from === step.to) {
    // Out to the right, down a little, and back: the label sits beside the loop.
    const reach = 30;
    const drop = 22;
    const path = `M${n(fromX)} ${n(y)}H${n(fromX + reach - 8)}a8 8 0 0 1 8 8v${n(drop - 16)}a8 8 0 0 1 -8 8H${n(fromX + 7)}`;
    return (
      `<path d="${path}" fill="none" stroke="${colour}" stroke-width="1.5"${dash}/>` +
      arrowHead(fromX + 1, y + drop, Math.PI, colour) +
      textAt(fromX + reach + 8, y + drop / 2, step.label, label)
    );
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
  return (
    `<path d="M${n(fromX)} ${n(y)}H${n(end)}" fill="none" stroke="${colour}" stroke-width="1.5"${dash}/>` +
    head +
    textAt((fromX + toX) / 2, y - 10, step.label, { ...label, anchor: "middle" })
  );
}
