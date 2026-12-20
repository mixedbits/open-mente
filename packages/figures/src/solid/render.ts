/**
 * Lays a 3D scene out as a figure: the picture in the middle with its solids' labels in columns beside it, joined
 * by leaders (the same callouts an illustration uses); or the picture with its front, top and side views; or the
 * picture beside its net. The heading, caption, type and colours are the theme's, as for every kind of figure.
 */
import { type Callout, type CalloutRequest, type Column, crossingLeaders, LABEL_STYLE, layoutColumn, naturalColumnWidth } from "../figure/callouts.ts";
import { materialTones } from "../figure/materials.ts";
import { Defs } from "../figure/paint.ts";
import { type Marker, separateMarkers } from "../figure/render.ts";
import { beginMarks, mark, marking } from "../motion/marks.ts";
import { caption, heading, openFigure, textAt } from "../paint.ts";
import { quoted, type Report } from "../report.ts";
import { type Box, n1, type Pt } from "../svg.ts";
import { wrap } from "../text.ts";
import { SPACE, type Theme, TYPE } from "../theme.ts";
import type { Kept } from "./labels.ts";
import { drawNet, netBox } from "./net.ts";
import { type CalloutSpot, type DrawnView, drawView, flatDimensions, type ViewOptions } from "./scene.ts";
import { type Scene3, type ViewName, VIEWS } from "./types.ts";
import { type Camera, cameraAt, dot, type View } from "./vec.ts";
import { work } from "./work.ts";

export type SolidFigure = { svg: string; width: number; height: number };

/**
 * Where the camera stands when whoever is looking has turned the scene, in degrees; and, while they are still turning
 * it, where its labels were in the frame before.
 */
export type Turn = { azimuth: number; elevation: number; kept?: Kept };

const MIN_WIDTH = 280;
const MAX_WIDTH = 1600;
const PAD = SPACE.margin;
/** Between the picture and a column of labels: room for a leader to start level before it turns. */
const COLUMN_GAP = 30;
const MAX_PICTURE_HEIGHT = 400;
const CAPTION_GAP = 16;
const PANEL_GAP = 36;
/** The tallest a row of flat views is drawn. */
const FLAT_ROW = 215;
/** Room kept round a scene that is being turned, for the labels and dimension lines that stand outside it. */
const TURN_MARGIN = 26;
/** A figure narrower than this has no room for labels beside its picture: they are numbered, with a key below. */
const KEY_BELOW = 560;
const KEY_GAP = 16;
const KEY_ROW_GAP = 8;
const KEY_COLUMN_GAP = 18;
/** The least a picture is drawn across with columns of labels beside it. */
const LEAST_PICTURE = 120;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

export function cameraOf(view: ViewName): Camera {
  const [azimuth, elevation] = VIEWS[view];
  return cameraAt(azimuth, elevation);
}

/** The camera a scene's own picture is taken from. */
function pictureCamera(scene: Scene3): Camera {
  return cameraAt(scene.camera.azimuth, scene.camera.elevation);
}

const PICTURE: ViewOptions = { hidden: false, shadow: true, marks: true, dimensions: "all", callouts: true };

type Context = { scene: Scene3; theme: Theme; defs: Defs; report: Report; width: number; kept?: Kept };

/** A view scaled so that one unit is one pixel, to learn the shape of its picture. */
function unitView(camera: Camera, scale: number = 1): View {
  return { camera, scale, ox: 0, oy: 0 };
}

/**
 * The view that fits `camera`'s picture of the scene, labels and all, into `width` by `height`. The labels are a
 * fixed size on the page while the solids scale, so the fit is found by drawing: once to see the picture's shape,
 * and again if the labels then push it past the room.
 */
function fitView(camera: Camera, width: number, height: number, options: ViewOptions, context: Context): { view: View; drawn: DrawnView } {
  const { scene, theme } = context;
  return quietly(() => {
    const trial = 200 / scene.size;
    let view = unitView(camera, trial);
    let drawn = drawView(scene, view, theme, new Defs("fit"), options);
    for (let round = 0; round < 2; round++) {
      const factor = Math.min(width / Math.max(drawn.box.w, 1), height / Math.max(drawn.box.h, 1));
      if (round > 0 && factor >= 1) break;
      // The second time only shrinks, and a little more than asked, so labels that do not scale still fit.
      const ease = round === 0 ? 1 : 0.97;
      view = unitView(camera, view.scale * factor * ease);
      drawn = drawView(scene, view, theme, new Defs("fit"), options);
    }
    return { view, drawn };
  });
}

/**
 * A drawing made only to measure, not to show. While a figure with steps is drawn, what a step can name is noted
 * as it is drawn; a trial must leave no notes, or the same thing would be noted at two sizes.
 */
function quietly<T>(draw: () => T): T {
  const marks = marking();
  beginMarks(undefined);
  try {
    // Only its size is used: it is drawn as coarsely as anything is.
    return work().measure(draw);
  } finally {
    beginMarks(marks);
  }
}

/** Draws for good with the view moved so that its picture's box starts at `(x, y)`. */
function drawAt(fitted: { view: View; drawn: DrawnView }, x: number, y: number, options: ViewOptions, context: Context): DrawnView {
  const view = { ...fitted.view, ox: x - fitted.drawn.box.x, oy: y - fitted.drawn.box.y };
  return drawView(context.scene, view, context.theme, context.defs, options);
}

// ---------------------------------------------------------------------------------------------------------------
// Callouts

function drawCallout(callout: Callout, theme: Theme): string {
  const style = LABEL_STYLE;
  const alignEnd = callout.request.side === "left";
  const x = alignEnd ? callout.box.x + callout.box.w : callout.box.x;
  const anchor = alignEnd ? "end" : "start";
  let markup = "";
  let y = callout.box.y;
  for (const line of callout.nameLines) {
    markup += textAt(x, y + style.nameLine / 2, line, { size: style.nameSize, weight: 600, fill: theme.text, anchor });
    y += style.nameLine;
  }
  for (const line of callout.noteLines) {
    markup += textAt(x, y + style.noteLine / 2, line, { size: style.noteSize, fill: theme.textMuted, anchor });
    y += style.noteLine;
  }
  return markup;
}

function drawLeaders(callouts: readonly Callout[], theme: Theme): string {
  let lines = "";
  let dots = "";
  for (const callout of callouts) {
    const leader = callout.leader;
    if (!leader) continue;
    leader.forEach((point, i) => {
      lines += `${i === 0 ? "M" : "L"}${n1(point.x)} ${n1(point.y)}`;
    });
    const end = leader[leader.length - 1]!;
    dots += `<circle cx="${n1(end.x)}" cy="${n1(end.y)}" r="2.6"/>`;
  }
  if (lines === "") return "";
  // Each leader twice: a wider pale line beneath keeps the thin dark one readable across the solids.
  return (
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${lines}" stroke="${theme.canvas}" stroke-width="3.2" stroke-opacity="0.7"/>` +
    `<path d="${lines}" stroke="${theme.leader}" stroke-width="1"/></g>` +
    `<g fill="${theme.leader}" stroke="${theme.canvas}" stroke-width="1.2">${dots}</g>`
  );
}

type Sided = { spot: CalloutSpot; side: "left" | "right" };

/** A leader that would cross this much more solid going to its own side than to the other goes to the other. */
const WORTH_CROSSING_OVER = 14;

/**
 * A label goes on the side of the picture its solid is on, unless its leader would then run across more of other
 * solids than it would the other way. With every label on one side of four or more, every other one crosses over.
 */
function chooseSides(spots: readonly CalloutSpot[], middle: number, kept?: Kept): Sided[] {
  const sided = spots.map((spot): Sided => {
    let side: "left" | "right" = spot.at.x < middle ? "left" : "right";
    if (side === "left" && spot.coverLeft > spot.coverRight + WORTH_CROSSING_OVER) side = "right";
    else if (side === "right" && spot.coverRight > spot.coverLeft + WORTH_CROSSING_OVER) side = "left";
    return { spot, side };
  });
  const left = sided.filter((entry) => entry.side === "left").length;
  const lopsided = sided.length >= 4 && (left === 0 || left === sided.length);
  if (lopsided) {
    const byHeight = [...sided].sort((a, b) => a.spot.at.y - b.spot.at.y);
    byHeight.forEach((entry, i) => {
      entry.side = i % 2 === 0 ? "right" : "left";
    });
  }
  if (kept === undefined) return sided;
  // While the figure is being turned a label stays on the side it was on: it is placed afresh once it is let go.
  for (const entry of sided) {
    const name = `${entry.spot.key}/${entry.spot.name}`;
    const before = kept.sides.get(name);
    if (kept.hold && before !== undefined) entry.side = before;
    kept.sides.set(name, entry.side);
  }
  return sided;
}

function requestsOf(sided: readonly Sided[], side: "left" | "right", shift: Pt, keys?: Map<CalloutRequest, string>): CalloutRequest[] {
  const requests: CalloutRequest[] = [];
  for (const entry of sided) {
    if (entry.side !== side) continue;
    const request: CalloutRequest = { name: entry.spot.name, anchor: { x: entry.spot.at.x + shift.x, y: entry.spot.at.y + shift.y }, side };
    if (entry.spot.note !== undefined) request.note = entry.spot.note;
    keys?.set(request, entry.spot.key);
    requests.push(request);
  }
  return requests;
}

/** The labels beside the picture and their leaders. Played in steps, each comes and goes with the solid it names. */
function drawCallouts(callouts: readonly Callout[], keys: Map<CalloutRequest, string>, theme: Theme): string {
  if (marking() === undefined) {
    let svg = drawLeaders(callouts, theme);
    for (const callout of callouts) svg += drawCallout(callout, theme);
    return svg;
  }
  let leaders = "";
  let texts = "";
  for (const callout of callouts) {
    const key = keys.get(callout.request) ?? "";
    leaders += mark(`${key}~l`, drawLeaders([callout], theme), { parent: key, when: "after" });
    texts += mark(`${key}~c`, drawCallout(callout, theme), { parent: key, when: "after" });
  }
  return leaders + texts;
}

function columnBottom(callouts: readonly Callout[]): number {
  let bottom = 0;
  for (const callout of callouts) bottom = Math.max(bottom, callout.box.y + callout.box.h);
  return bottom;
}

function noteSpots(spots: readonly CalloutSpot[], callouts: readonly Callout[], report: Report): void {
  for (const spot of spots) {
    if (spot.hidden) report.must(`label "${spot.name}"`, "nothing of what it names shows from this view: move it, cut what covers it, or make that see-through");
  }
  for (const [first, second] of crossingLeaders(callouts)) {
    report.note(`label "${first.request.name}"`, `its leader crosses the one to "${second.request.name}"`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Layouts

type Body = { svg: string; height: number };
/** A picture, and how many pixels one unit of its scene is drawn at. */
type Picture = Body & { scale: number };

/** A numbered disc, as an illustration's key has: filled with the theme's ink and numbered in the page's colour. */
function numberBadge(centre: Pt, number: number, theme: Theme): string {
  const size = number > 9 ? TYPE.caption : TYPE.edge;
  return (
    `<circle cx="${n1(centre.x)}" cy="${n1(centre.y)}" r="${LABEL_STYLE.badgeRadius}" fill="${theme.text}" stroke="${theme.canvas}" stroke-width="1.5"/>` +
    textAt(centre.x, centre.y, String(number), { size, weight: 600, fill: theme.canvas, anchor: "middle" })
  );
}

/**
 * The labels of a narrow figure: a number on each thing named and a key of the names under the picture, as a narrow
 * illustration has. Played in steps, a number and its name come and go with the solid.
 */
function numberedKey(spots: readonly CalloutSpot[], frame: Box, x: number, inner: number, context: Context): Body {
  const { theme } = context;
  const style = LABEL_STYLE;
  const markers: Marker[] = spots.map((spot, index) => ({ at: spot.at, number: index + 1, colour: theme.text }));
  separateMarkers(markers, frame, style.badgeRadius);
  const columns = inner >= 330 && spots.length >= 4 ? 2 : 1;
  const columnWidth = (inner - (columns - 1) * KEY_COLUMN_GAP) / columns;
  const indent = style.badgeRadius * 2 + 7;
  const entries = spots.map((spot) => {
    const nameLines = wrap(spot.name, columnWidth - indent, style.nameSize, 600, 2);
    const noteLines = spot.note === undefined ? [] : wrap(spot.note, columnWidth - indent, style.noteSize, 400, 4);
    return { nameLines, noteLines, height: nameLines.length * style.nameLine + noteLines.length * style.noteLine };
  });
  let total = 0;
  for (const entry of entries) total += entry.height + KEY_ROW_GAP;
  const top = frame.y + frame.h + KEY_GAP;
  let svg = "";
  let column = 0;
  let rowY = top;
  let bottom = top;
  entries.forEach((entry, index) => {
    // The second column starts once the first holds half of the key's height.
    if (columns === 2 && column === 0 && rowY - top >= total / 2) {
      column = 1;
      rowY = top;
    }
    const rowX = x + column * (columnWidth + KEY_COLUMN_GAP);
    let row = numberBadge({ x: rowX + style.badgeRadius, y: rowY + style.nameLine / 2 }, index + 1, theme);
    let lineY = rowY;
    for (const line of entry.nameLines) {
      row += textAt(rowX + indent, lineY + style.nameLine / 2, line, { size: style.nameSize, weight: 600, fill: theme.text });
      lineY += style.nameLine;
    }
    for (const line of entry.noteLines) {
      row += textAt(rowX + indent, lineY + style.noteLine / 2, line, { size: style.noteSize, fill: theme.textMuted });
      lineY += style.noteLine;
    }
    const key = spots[index]!.key;
    svg += mark(`${key}~l`, numberBadge(markers[index]!.at, index + 1, theme), { parent: key, when: "after" });
    svg += mark(`${key}~c`, row, { parent: key, when: "after" });
    bottom = Math.max(bottom, rowY + entry.height);
    rowY += entry.height + KEY_ROW_GAP;
  });
  return { svg, height: bottom - frame.y };
}

/** Whether anything in the scene is named by a label beside the picture: a solid, or a shell of a ball. */
function hasCallouts(scene: Scene3): boolean {
  return scene.solids.some((solid) => {
    if (solid.label !== undefined) return true;
    return solid.body.kind === "ball" && solid.body.layers.some((layer) => layer.label !== undefined);
  });
}

/** What a picture that shares the figure with other drawings is held to. */
type Share = { height: number; dimensions: ViewOptions["dimensions"] };

/**
 * Whether the labels of a picture that shares the figure can stand beside it as they are: every name whole on its
 * line, in the room the picture leaves when it is drawn as large as it would be with no label at all. A picture
 * among other drawings is never made smaller for a label, and a name is never cut to fit: the title usually says it.
 */
function labelsFitBeside(sided: readonly Sided[], columns: number, cap: number, camera: Camera, inner: number, share: Share, context: Context): boolean {
  for (const side of ["left", "right"] as const) {
    const requests = requestsOf(sided, side, { x: 0, y: 0 });
    if (requests.length > 0 && naturalColumnWidth(requests, Infinity, LABEL_STYLE) > cap) return false;
  }
  const alone = fitView(camera, inner, share.height, { ...PICTURE, dimensions: share.dimensions }, context);
  return columns <= inner - alone.drawn.box.w;
}

/**
 * The picture with its labels beside it, or numbered with a key below in a narrow figure. `stable` fixes the
 * scale, so a scene being turned does not swell and shrink. With a `share` the picture is one drawing among
 * several, in the room it is given: where that leaves no room for labels beside it, they are left out with a note.
 */
function pictureWithLabels(camera: Camera, x: number, y: number, inner: number, stable: boolean, context: Context, share?: Share): Picture {
  const { scene, theme, report } = context;
  const base: ViewOptions = share === undefined ? PICTURE : { ...PICTURE, dimensions: share.dimensions };
  const options: ViewOptions = context.kept === undefined ? base : { ...base, kept: context.kept };
  const most = share === undefined ? MAX_PICTURE_HEIGHT : share.height;
  // A first look, only to learn which side of the picture each labelled solid is on.
  let sided: Sided[] = [];
  if (hasCallouts(scene)) {
    const look = quietly(() => drawView(scene, unitView(camera, 200 / scene.size), theme, new Defs("fit"), base));
    sided = chooseSides(look.spots, look.box.x + look.box.w / 2);
  }
  // A picture that shares the figure is small: its few labels are given their full width or are not drawn at all.
  const cap = share === undefined ? Math.min(230, inner * 0.27) : 230;
  const widthOf = (side: "left" | "right"): number => {
    const requests = requestsOf(sided, side, { x: 0, y: 0 });
    if (requests.length === 0) return 0;
    return naturalColumnWidth(requests, cap, LABEL_STYLE) + COLUMN_GAP;
  };
  let leftWidth = widthOf("left");
  let rightWidth = widthOf("right");
  if (stable && sided.length > 0) {
    // While it is turned a label may change sides: both columns keep their room so the picture stays put.
    leftWidth = Math.max(leftWidth, rightWidth);
    rightWidth = leftWidth;
  }
  const keyed = share === undefined && context.width < KEY_BELOW && sided.length > 0;
  if (share !== undefined && sided.length > 0 && !labelsFitBeside(sided, leftWidth + rightWidth, cap, camera, inner, share, context)) {
    for (const entry of sided) {
      report.note(`label "${entry.spot.name}"`, "is not drawn: beside the other drawings of this figure there is no room for it; say it in the title or the caption, or leave out the views or the net");
    }
    sided = [];
  }
  if (keyed || sided.length === 0) {
    leftWidth = 0;
    rightWidth = 0;
  }
  const room = Math.max(LEAST_PICTURE, inner - leftWidth - rightWidth);
  let fitted: { view: View; drawn: DrawnView };
  if (stable) {
    // Sized to the ball the whole scene turns inside, with a margin for the labels set in the picture.
    const side = Math.min(room, most);
    const half = side / 2;
    const view = unitView(camera, Math.max(half - TURN_MARGIN, half * 0.6) / scene.radius);
    const centre = { x: view.scale * dot(scene.centre, camera.right), y: -view.scale * dot(scene.centre, camera.up) };
    const box = { x: centre.x - half, y: centre.y - half, w: side, h: side };
    fitted = { view, drawn: { svg: "", box, spots: [], labelBoxes: [], crossed: () => [] } };
  } else {
    fitted = fitView(camera, room, most, base, context);
  }
  const box = fitted.drawn.box;
  const pictureX = x + leftWidth + (room - box.w) / 2;
  const drawn = drawAt(fitted, pictureX, y, options, context);
  // Not while it is turned: then a label crosses a line for a moment and is clear of it the next.
  if (!stable) {
    for (const text of drawn.crossed()) report.note(`label "${quoted(text)}"`, "a line or an edge of the picture runs through it; shorten it, or move what it names");
  }
  const scale = fitted.view.scale;
  if (sided.length === 0) return { svg: drawn.svg, height: box.h, scale };
  if (keyed) {
    noteSpots(drawn.spots, [], report);
    const key = numberedKey(drawn.spots, { x: pictureX, y, w: box.w, h: box.h }, x, inner, context);
    return { svg: drawn.svg + key.svg, height: key.height, scale };
  }

  const finalSides = stable ? chooseSides(drawn.spots, pictureX + box.w / 2, context.kept) : sided.map((entry, i) => ({ side: entry.side, spot: drawn.spots[i] ?? entry.spot }));
  const callouts: Callout[] = [];
  const keys = new Map<CalloutRequest, string>();
  for (const side of ["left", "right"] as const) {
    const requests = requestsOf(finalSides, side, { x: 0, y: 0 }, keys);
    if (requests.length === 0) continue;
    const width = (side === "left" ? leftWidth : rightWidth) - COLUMN_GAP;
    const edge = side === "left" ? pictureX - COLUMN_GAP : pictureX + box.w + COLUMN_GAP;
    const column: Column = { side, edge, width, top: y, bottom: Math.max(y + box.h, y + 60) };
    callouts.push(...layoutColumn(requests, column, LABEL_STYLE));
  }
  noteSpots(drawn.spots, callouts, report);
  const svg = drawn.svg + drawCallouts(callouts, keys, theme);
  const height = Math.max(box.h, columnBottom(callouts) - y);
  return { svg, height, scale };
}

function panelCaption(text: string, x: number, y: number, theme: Theme): string {
  return textAt(x, y, text.toUpperCase(), { size: TYPE.group, weight: 600, fill: theme.groupLabel, anchor: "middle", tracking: 0.06 });
}

const FLAT: Omit<ViewOptions, "dimensions"> = { hidden: true, shadow: false, marks: false, callouts: false };

/**
 * The picture with the three views a drawing office gives: top above front, side beside front, each pair sharing
 * the edge they have in common, and the picture in the fourth corner.
 */
function threeViews(x: number, y: number, inner: number, context: Context): Body {
  const { scene, theme, defs } = context;
  const cameras = { front: cameraOf("front"), top: cameraOf("top"), side: cameraOf("side") };
  const names = ["front", "top", "side"] as const;
  // Each dimension goes on the first view that shows it at its true length.
  const taken = new Set<number>();
  const shown: Record<(typeof names)[number], Set<number>> = { front: new Set(), top: new Set(), side: new Set() };
  for (const name of names) {
    for (const index of flatDimensions(scene, unitView(cameras[name], 100 / scene.size))) {
      if (taken.has(index)) continue;
      taken.add(index);
      shown[name].add(index);
    }
  }
  const optionsOf = (name: (typeof names)[number]): ViewOptions => ({ ...FLAT, dimensions: shown[name] });
  const column = (inner - PANEL_GAP) / 2;
  // One scale for the three, found on a trial drawing with its dimension labels in place.
  const trial = 100 / scene.size;
  const measureAt = (name: (typeof names)[number], scale: number): DrawnView => {
    return quietly(() => drawView(scene, unitView(cameras[name], scale), theme, new Defs("fit"), optionsOf(name)));
  };
  const sizeAt = (scale: number): Record<(typeof names)[number], DrawnView> => ({
    front: measureAt("front", scale),
    top: measureAt("top", scale),
    side: measureAt("side", scale),
  });
  let scale = trial;
  let sizes = sizeAt(scale);
  for (let round = 0; round < 2; round++) {
    const widest = Math.max(sizes.front.box.w, sizes.top.box.w, sizes.side.box.w, 1);
    const tallest = Math.max(sizes.front.box.h, sizes.top.box.h, sizes.side.box.h, 1);
    const factor = Math.min(column / widest, FLAT_ROW / tallest);
    if (round > 0 && factor >= 1) break;
    scale *= factor * (round === 0 ? 1 : 0.97);
    sizes = sizeAt(scale);
  }
  const captionRoom = 22;
  const topRow = Math.max(sizes.top.box.h, FLAT_ROW * 0.8);
  const bottomRow = Math.max(sizes.front.box.h, sizes.side.box.h);
  const leftWidth = Math.max(sizes.front.box.w, sizes.top.box.w);
  const used = leftWidth + PANEL_GAP + Math.max(sizes.side.box.w, column * 0.8);
  const left = x + Math.max(0, (inner - used) / 2);
  const rightX = left + leftWidth + PANEL_GAP;
  const bottomY = y + topRow + captionRoom + 18;

  // Top and front share the across of the page; front and side share its up.
  const frontView: View = { camera: cameras.front, scale, ox: left - Math.min(sizes.front.box.x, sizes.top.box.x), oy: bottomY - Math.min(sizes.front.box.y, sizes.side.box.y) };
  const topView: View = { camera: cameras.top, scale, ox: frontView.ox, oy: y + (topRow - sizes.top.box.h) - sizes.top.box.y };
  const sideView: View = { camera: cameras.side, scale, ox: rightX - sizes.side.box.x, oy: frontView.oy };
  let svg = "";
  const draw = (name: (typeof names)[number], view: View, label: string, captionY: number): void => {
    const drawn = drawView(scene, view, theme, defs, optionsOf(name));
    svg += drawn.svg + panelCaption(label, drawn.box.x + drawn.box.w / 2, captionY, theme);
  };
  draw("top", topView, "Top", y + topRow + 13);
  draw("front", frontView, "Front", bottomY + bottomRow + 13);
  draw("side", sideView, "Side", bottomY + bottomRow + 13);

  // A dimension that no flat view shows at its true length is drawn on the picture, and so are the labels.
  const leftOver = new Set<number>();
  scene.dimensions.forEach((_, index) => {
    if (!taken.has(index)) leftOver.add(index);
  });
  const pictureWidth = Math.max(sizes.side.box.w, column * 0.8);
  const picture = pictureWithLabels(pictureCamera(scene), rightX, y, pictureWidth, false, context, { height: topRow, dimensions: leftOver });
  svg += lowered(picture.svg, (topRow - picture.height) / 2);
  return { svg, height: bottomY + bottomRow + captionRoom - y };
}

/** `svg` moved down by `by`, when that is down at all: a drawing shorter than its row sits in the middle of it. */
function lowered(svg: string, by: number): string {
  if (by < 0.5) return svg;
  return `<g transform="translate(0 ${n1(by)})">${svg}</g>`;
}

/** The picture on the left and the solid's net, to the same scale, on the right. */
function pictureWithNet(netIndex: number, x: number, y: number, inner: number, context: Context): Body {
  const { scene, theme } = context;
  const solid = scene.solids[netIndex]!;
  const source = solid.net!;
  const half = (inner - PANEL_GAP) / 2;
  const share: Share = { height: MAX_PICTURE_HEIGHT * 0.8, dimensions: "all" };
  const picture = pictureWithLabels(pictureCamera(scene), x, y, half, false, context, share);
  const flat = netBox(source);
  // The net is drawn to the picture's own scale where it fits, so an edge is as long unfolded as on the solid.
  const scale = Math.min(picture.scale, half / flat.w, (MAX_PICTURE_HEIGHT * 0.85) / flat.h);
  const netHeight = flat.h * scale;
  const height = Math.max(picture.height, netHeight);
  let svg = lowered(picture.svg, (height - picture.height) / 2);
  const netX = x + half + PANEL_GAP + (half - flat.w * scale) / 2;
  svg += drawNet(source, materialTones(solid.material, theme.name), scale, netX, y + (height - netHeight) / 2);
  svg += panelCaption("Net", netX + (flat.w * scale) / 2, y + height + 14, theme);
  return { svg, height: height + 24 };
}

/**
 * Draws a 3D scene that has been read from its spec. With `turn`, it is drawn from where it has been turned
 * to, at a size that does not change as it turns.
 */
export function renderSolid(scene: Scene3, theme: Theme, id: string, maxWidth: number, report: Report, turn?: Turn): SolidFigure {
  const width = clamp(Math.round(maxWidth), MIN_WIDTH, MAX_WIDTH);
  const inner = width - 2 * PAD;
  const context: Context = { scene, theme, defs: new Defs(id), report, width };
  if (turn?.kept !== undefined) context.kept = turn.kept;
  const head = heading(theme, scene.title, scene.subtitle, PAD, PAD, inner);
  let body = head.svg;
  let y = PAD + head.height;

  // How many times the layout draws the scene: three views are four drawings, a picture with its net one and a bit.
  work().scene(scene, turn === undefined && scene.threeViews ? 4 : 1);
  let drawn: Body;
  if (turn !== undefined) drawn = pictureWithLabels(cameraAt(turn.azimuth, turn.elevation), PAD, y, inner, true, context);
  else if (scene.threeViews) drawn = threeViews(PAD, y, inner, context);
  else if (scene.net !== undefined) drawn = pictureWithNet(scene.net, PAD, y, inner, context);
  else drawn = pictureWithLabels(pictureCamera(scene), PAD, y, inner, false, context);
  body += drawn.svg;
  y += drawn.height;
  if (work().spent && !work().told) {
    work().told = true;
    report.note("figure", "has too much in it for the engine to work out everything that is hidden behind something else: some labels and lines may stand over what should cover them; use fewer solids, or simpler ones");
  }

  const foot = caption(theme, scene.caption, PAD, y + CAPTION_GAP, inner);
  body += foot.svg;
  if (foot.height > 0) y += CAPTION_GAP + foot.height;
  const height = Math.ceil(y + PAD);
  const opening = openFigure(theme, { id, width, height, dots: false, cards: false, label: scene.title || "figure" });
  return { svg: `${opening}${context.defs.toString()}${body}</svg>`, width, height };
}

