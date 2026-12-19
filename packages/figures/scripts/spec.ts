/**
 * Writes the tables of `SPEC.md` from the format's own (`node scripts/spec.ts`): every object's keys and every
 * closed list's names, between the two marker lines. The rest of `SPEC.md` is written by hand. Run it after a
 * change to `src/format.ts` or `src/limits.ts`; a test fails if the file and the engine drift apart.
 */
import { readFileSync, writeFileSync } from "node:fs";
import * as format from "../src/format.ts";
import { LIMITS } from "../src/limits.ts";

const START = "<!-- tables: written by scripts/spec.ts, do not edit -->";
const END = "<!-- end of tables -->";

function code(words: readonly string[]): string {
  return words.map((word) => `\`${word}\``).join(", ");
}

function spellings(table: Readonly<Record<string, string>>): string {
  const entries = Object.entries(table);
  if (entries.length === 0) return "";
  return entries.map(([other, word]) => `\`${other}\` → \`${word}\``).join(", ");
}

const OBJECT_TITLES: Record<format.ObjectName, string> = {
  graph: "A diagram (`architecture`, `state`, `flow`)",
  node: "A node (`nodes[]`)",
  group: "A group (`groups[]`)",
  edge: "An edge (`edges[]`)",
  sequence: "A `sequence`",
  participant: "A participant (`participants[]`)",
  message: "A message (`messages[]`): a call (`from`, `to`) or a note (`note`, `over`)",
  chart: "A chart (`bar`, `line`, `area`, `scatter`, `pie`, `donut`, `histogram`, `plot`)",
  series: "A series (`series[]`)",
  slice: "A slice (`slices[]`)",
  fn: "A function (`functions[]`)",
  figure: "An illustration (`figure`)",
  panel: "A panel (`panels[]`)",
  part: "A part (`parts[]`), besides its one shape and the keys that go with it",
  flow: "A flow (`flows[]`)",
  repeat: "A repeat (`repeat`): `along` a path or `in` a part",
  scene: "A 3D figure (`solid`)",
  solid: "A solid (`solids[]`), besides its one shape",
  layer: "A layer of a sphere (`layers[]`)",
  axes: "Axes (`axes`, when it is an object)",
  vector: "A vector (`vectors[]`)",
  line: "A line (`lines[]`)",
  point: "A point (`points[]`)",
  angle: "An angle (`angles[]`)",
  dim: "A dimension (`dims[]`): a measure `of` a solid, or the distance `from` one place `to` another",
  step: "A step (`steps[]`)",
};

function objectRows(): string[] {
  const rows = ["| Object | Keys | Other spellings read | Old spellings read, with a warning |", "|---|---|---|---|"];
  for (const name of Object.keys(format.OBJECTS) as format.ObjectName[]) {
    const one: format.ObjectFormat = format.OBJECTS[name];
    const others: string[] = [];
    if (Object.keys(one.aliases).length > 0) others.push(spellings(one.aliases));
    if (one.otherForms.length > 0) others.push(`another form under ${code(one.otherForms)}`);
    if (one.style.length > 0) others.push(`style, not part of the format: ${code(one.style)}`);
    rows.push(`| ${OBJECT_TITLES[name]} | ${code(one.keys)} | ${others.join("; ")} | ${spellings(one.renamed)} |`);
  }
  return rows;
}

function shapeRows(): string[] {
  const rows = ["| Shape of a part | Keys that go with it | Not allowed on it |", "|---|---|---|"];
  for (const shape of format.PART_SHAPES) {
    const without: string[] = [];
    if (format.NOT_REPEATED.includes(shape)) without.push("repeat");
    if (shape === "link") for (const key of format.LINK_WITHOUT) if (!without.includes(key)) without.push(key);
    const old = spellings(format.PART_FORMATS[shape].renamed);
    const options = code(format.PART_SHAPE_OPTIONS[shape]) + (old === "" ? "" : ` (old spelling: ${old})`);
    rows.push(`| \`${shape}\` | ${options} | ${code(without)} |`);
  }
  rows.push("", `Other words read as a part's shape: ${spellings(format.PART_SHAPE_ALIASES)}.`, "");
  rows.push("| Shape of a solid | Keys that go with it |", "|---|---|");
  for (const shape of format.SOLID_SHAPES) rows.push(`| \`${shape}\` | ${code(format.SOLID_SHAPE_OPTIONS[shape])} |`);
  rows.push("", `Other words read as a solid's shape: ${spellings(format.SOLID_SHAPE_ALIASES)}.`);
  return rows;
}

function listRows(): string[] {
  const lists: [string, readonly string[], Readonly<Record<string, string>>][] = [
    ["`type`", format.ALL_TYPES, format.TYPE_ALIASES],
    ["`kind` of an architecture node or a participant", format.ROLE_KINDS, format.ROLE_KIND_ALIASES],
    ["`kind` of a flow node", format.FLOW_KINDS, format.FLOW_KIND_ALIASES],
    ["`kind` of a state node", format.STATE_KINDS, format.STATE_KIND_ALIASES],
    ["`kind` of an edge", format.EDGE_KINDS, format.EDGE_KIND_ALIASES],
    ["`kind` of a message", format.MESSAGE_KINDS, format.MESSAGE_KIND_ALIASES],
    ["`arrows` of an edge", format.ARROWS, {}],
    ["`direction` of a diagram", format.DIRECTIONS, format.DIRECTION_ALIASES],
    ["`color` of a node, a group, a flow, a vector, a series", format.COLORS, format.COLOR_ALIASES],
    ["`material` of a part, a solid, a layer; a step's `set`", format.MATERIALS, format.MATERIAL_ALIASES],
    ["`labels` of an illustration", format.LABEL_SIDES, {}],
    ["side of a part a link ends on (`\"id.left\"`)", format.LINK_SIDES, {}],
    ["`view` of a 3D figure or of a step", format.VIEWS_NAMED, format.VIEW_ALIASES],
    ["`cut` of a sphere", format.CUTS, {}],
    ["`axis` of a solid", format.AXES, {}],
    ["`measure` of a dimension", format.MEASURES, format.MEASURE_ALIASES],
    ["`dir` of a vector, when not `[x, y, z]`", format.VECTOR_DIRECTIONS, format.VECTOR_DIRECTION_ALIASES],
    ["place on a solid (`\"id.top\"`), besides three signs", format.SOLID_PLACES, format.SOLID_PLACE_ALIASES],
  ];
  const rows = ["| List | Names | Other words read as one of them |", "|---|---|---|"];
  for (const [title, names, others] of lists) rows.push(`| ${title} | ${code(names)} | ${spellings(others)} |`);
  return rows;
}

function boundRows(): string[] {
  const rows = ["| Number | Least | Most |", "|---|---|---|"];
  for (const [name, [least, most]] of Object.entries(format.BOUNDS)) rows.push(`| \`${name}\` | ${least} | ${most} |`);
  return rows;
}

function limitRows(): string[] {
  const rows = ["| Limit | Value |", "|---|---|"];
  for (const [name, value] of Object.entries(LIMITS)) rows.push(`| \`${name}\` | ${value} |`);
  return rows;
}

export function tables(): string {
  const lines = [
    START,
    "",
    "### Objects and their keys",
    "",
    ...objectRows(),
    "",
    "### Shapes",
    "",
    ...shapeRows(),
    "",
    "### Closed lists",
    "",
    ...listRows(),
    "",
    "### Limits",
    "",
    ...limitRows(),
    "",
    "### Bounds of numbers",
    "",
    ...boundRows(),
    "",
    END,
  ];
  return lines.join("\n");
}

/** `SPEC.md` with its tables written anew. */
export function withTables(spec: string): string {
  const from = spec.indexOf(START);
  const to = spec.indexOf(END);
  if (from < 0 || to < 0) throw new Error("SPEC.md has lost its marker lines");
  return spec.slice(0, from) + tables() + spec.slice(to + END.length);
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const path = new URL("../SPEC.md", import.meta.url);
  writeFileSync(path, withTables(readFileSync(path, "utf8")));
  console.log("SPEC.md: tables written");
}
