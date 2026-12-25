import { describe, expect, it } from "vitest";
import { type Box, boxOf, labelSize, textWidth } from "./geometry.ts";
import { read, still } from "./index.ts";
import { labelBoxAt } from "./labels.ts";
import type { Item, Scene } from "./types.ts";

/** Sketches whose labels used to sit on their shapes and on each other (SK12): each laid out with room for them. */
const REPLICA_ROW = `title: Writes, a replica and a backup
use systems
sketchy
checkout = service "Checkout"
primary = database "Primary"
replica = database "Replica"
report = service "Report"
backup = database "Backup (tested)"
row checkout primary replica report gap 20
backup below primary gap 20
checkout -> primary "writes"
primary --> replica "async, ~40s lag"
report -> replica "reads / scan"
primary -> backup "snapshot"`;

const REPLICA_GRAPH = `use systems
checkout = service "Checkout"
primary = database "Primary"
replica = database "Replica"
report = service "Report"
backup = database "Backup (tested)"
checkout -> primary "writes"
primary --> replica "async, ~40s lag"
report -> replica "reads / scan"
primary -> backup "snapshot"`;

const TREE = `ceo = rect "CEO"
cto = rect "CTO"
cfo = rect "CFO"
eng = rect "Engineering"
ops = rect "Operations"
fin = rect "Finance"
ceo -> cto "reports"
ceo -> cfo "reports"
cto -> eng
cto -> ops
cfo -> fin
layout tree`;

const CYCLE = `sea = circle "Ocean" blue fill
cloud = circle "Clouds" gray fill
rain = circle "Rain" teal fill
river = circle "Rivers" green fill
ring sea cloud rain river
sea -> cloud "evaporation" curved
cloud -> rain "condensation" curved
rain -> river "precipitation" curved
river -> sea "runoff" curved`;

const LONG_LABELS = `cust = rect "Customer's bank account"
proc = rect "Card network and payment processor" fill blue
merch = rect "Merchant's settlement account"
row cust proc merch
cust -> proc "authorizes the charge when the card is used"
proc -> merch "settles the funds after the daily batch closes"`;

const GRID = `a = rect "Sensor"
b = rect "Filter"
c = rect "Store"
d = rect "Alarm"
grid 2 a b c d
a -> b "raw readings"
c -> d "over the limit"
a -> c "every second"`;

const BELOW = `e = rect "Input"
f = rect "Output"
g = circle "Log"
f below e
g left of f
e -> f "transformed and checked"
f -> g "written to"`;

const FIXTURES: [string, string][] = [
  ["a replica, in a row", REPLICA_ROW],
  ["a replica, laid out as a graph", REPLICA_GRAPH],
  ["a tree", TREE],
  ["a cycle", CYCLE],
  ["long labels", LONG_LABELS],
  ["a grid", GRID],
  ["shapes placed below and beside another", BELOW],
];

function intersects(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** Every drawn shape that isn't a link, with its box. */
function shapeBoxes(scene: Scene): { item: Item; box: Box }[] {
  const byName = new Map(scene.items.map((it) => [it.name, it]));
  return scene.items.flatMap((item) => {
    if (item.hidden || item.shape.kind === "link" || item.shape.kind === "group") return [];
    const box = boxOf(item, byName);
    return box ? [{ item, box }] : [];
  });
}

/** Every link's label, with its box as drawn (its pill and all). */
function labelBoxes(scene: Scene): { item: Item; box: Box }[] {
  return scene.items.flatMap((item) => {
    if (item.shape.kind !== "link" || !item.label) return [];
    const at = item.shape.labelAt;
    if (!at) throw new Error(`${item.label} has no place`);
    return [{ item, box: labelBoxAt(item, at) }];
  });
}

describe("room for labels (SK12)", () => {
  for (const [name, text] of FIXTURES) {
    it(`no label covers a shape or another label: ${name}`, () => {
      const scene = read(text);
      expect(scene.problems).toEqual([]);
      const shapes = shapeBoxes(scene);
      const labels = labelBoxes(scene);
      expect(labels.length).toBeGreaterThan(0);
      for (const label of labels) {
        for (const shape of shapes) {
          expect(intersects(label.box, shape.box), `"${label.item.label}" covers ${shape.item.name}`).toBe(false);
        }
      }
      labels.forEach((a, i) => {
        for (const b of labels.slice(i + 1)) expect(intersects(a.box, b.box), `"${a.item.label}" covers "${b.item.label}"`).toBe(false);
      });
    });
  }

  it("spreads shapes in a row for the label between them, and keeps a gap given for shapes with no link", () => {
    const scene = read(REPLICA_ROW);
    const byName = new Map(scene.items.map((it) => [it.name, it]));
    const box = (name: string) => boxOf(byName.get(name)!, byName)!;
    const lag = labelBoxes(scene).find(({ item }) => item.label === "async, ~40s lag")!;
    expect(box("replica").x0 - box("primary").x1).toBeGreaterThan(lag.box.x1 - lag.box.x0);
    const loose = read('a = rect "A"\nb = rect "B"\nrow a b gap 20');
    const looseNames = new Map(loose.items.map((it) => [it.name, it]));
    expect(boxOf(looseNames.get("b")!, looseNames)!.x0 - boxOf(looseNames.get("a")!, looseNames)!.x1).toBeCloseTo(20);
  });

  it("wraps a long label on lines of its own, in a shape and on a link", () => {
    const svg = still(read(LONG_LABELS)).svg;
    expect(svg).toContain("<tspan");
    expect(svg).toMatch(/<tspan [^>]*>Card network and payment<\/tspan><tspan [^>]*>processor<\/tspan>/);
    expect(svg).toMatch(/<tspan [^>]*>authorizes the<\/tspan>/);
  });

  it("keeps every label inside the picture, a label wider than its shape and a wide script's too", () => {
    const sketches = [
      'circle 5 "center of mass here"',
      'a = circle 5 "Center of mass" at (100, 60)\nb = rect 30 20 "Nucleus membrane" at (140, 60)',
      'd = dot "a point with a long name" at (0, 0)',
      't = text "데이터베이스 서버" at (190, 10)',
      LONG_LABELS,
      CYCLE,
    ];
    for (const text of sketches) {
      const scene = read(text);
      const svg = still(scene).svg;
      const [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!.map(Number);
      const [, dx, dy] = /<g transform="translate\((-?[\d.]+) (-?[\d.]+)\)">/.exec(svg)!.map(Number);
      const boxes = scene.items.flatMap((item) => {
        if (!item.label) return [];
        if (item.shape.kind === "link") return item.shape.labelAt ? [labelBoxAt(item, item.shape.labelAt)] : [];
        const [lw, lh] = labelSize(item);
        return [{ x0: item.x - lw / 2, y0: item.y - lh / 2, x1: item.x + lw / 2, y1: item.y + lh / 2 }];
      });
      expect(boxes.length).toBeGreaterThan(0);
      for (const b of boxes) {
        expect(b.x0 + dx!, text).toBeGreaterThanOrEqual(0);
        expect(b.y0 + dy!, text).toBeGreaterThanOrEqual(0);
        expect(b.x1 + dx!, text).toBeLessThanOrEqual(w!);
        expect(b.y1 + dy!, text).toBeLessThanOrEqual(h!);
      }
    }
    // A wide letter counts as a whole em, so a box fits a label in Korean, Chinese or Japanese.
    expect(textWidth("서버", 12)).toBe(24);
    expect(textWidth("ab", 10)).toBeCloseTo(11.2);
  });

  it("keeps the gaps given when a motion moves a shape to a point, so it arrives where it was meant to", () => {
    const text = 'a = rect "A"\nb = rect "B"\nrow a b gap 10\na -> b "a long label here"\nmove a to (40, 60)';
    const scene = read(text);
    const byName = new Map(scene.items.map((it) => [it.name, it]));
    const gap = boxOf(byName.get("b")!, byName)!.x0 - boxOf(byName.get("a")!, byName)!.x1;
    expect(gap).toBeCloseTo(10);
    const spread = read(text.replace("\nmove a to (40, 60)", ""));
    const spreadNames = new Map(spread.items.map((it) => [it.name, it]));
    expect(boxOf(spreadNames.get("b")!, spreadNames)!.x0 - boxOf(spreadNames.get("a")!, spreadNames)!.x1).toBeGreaterThan(60);
  });

  it("draws every sketch with one stroke width, one type scale, clean strokes and no empty canvas round a laid-out figure", () => {
    for (const [, text] of FIXTURES) {
      const scene = read(text);
      const { svg } = still(scene);
      // A halo only round a label's letters (paint-order on text), never on a stroke.
      expect(svg).not.toMatch(/<(?!text)[a-z]+ [^>]*paint-order/);
      for (const item of scene.items) {
        expect(item.style.width).toBe(1.25);
        expect(item.style.textSize).toBeGreaterThanOrEqual(12);
      }
    }
    // A still is its shapes with a margin, not the 200 by 120 canvas round them (a picture that moves keeps it).
    const svg = still(read('a = rect "A" at (150, 100)')).svg;
    expect(svg).toMatch(/viewBox="0 0 72 61"/);
  });
});
