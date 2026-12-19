import { angleArc, hashSteps, radiusForSide, regularPoints, wedgePoints } from "./construct.ts";
import { LIMIT as NUMBER_LIMIT } from "./expr.ts";
import { labelSize, leaves, moveBy, parsePath } from "./geometry.ts";
import { cleanLabel, computed, lex, splitStatements, type Token } from "./lexer.ts";
import { LIBRARIES, libraryText } from "./libraries.ts";
import { readThree, THREE_WORDS } from "./three.ts";
import {
  type Colour,
  COLOURS,
  type Edge,
  type Heads,
  type Item,
  type Motion,
  type Placement,
  type Pt,
  type Route,
  type Scene,
  type Shape,
  type Style,
} from "./types.ts";

/**
 * Reads a sketch's text into a scene: one statement a line (or several, split by `;`), `def` and `repeat` blocks
 * indented under their header. Nothing in the text is run: arithmetic is read by `expr.ts`, labels are escaped when
 * drawn, and a line that can't be read is left out with a note in `problems`.
 */

export const LIMITS = {
  text: 20_000,
  lines: 400,
  statements: 2_000,
  items: 300,
  motions: 60,
  steps: 20,
  repeat: 100,
  depth: 4,
  points: 200,
  sides: 60,
  /** `$` names a scope can see: its lets, def inputs and repeat counters, with those of the scopes around it. */
  bindings: 100,
  size: 1000,
  seconds: 10,
  stepSeconds: 30,
  /** Names looked up in all, a `cell*` costing one for each shape it looks through. */
  lookups: 20_000,
};

const SHAPES = new Set(["rect", "circle", "ellipse", "dot", "text", "arc", "line", "arrow", "curve", "poly", "path", "regular", "angle"]);
const MOTIONS = new Set(["draw", "fade", "move", "along", "rotate", "scale", "pulse", "highlight", "flow", "wait"]);
const ARRANGE = new Set(["row", "column", "grid", "ring", "align"]);
const BESIDE = new Set(["right", "left", "above", "below", "inside", "between"]);
const EDGES = new Set<string>(["top", "bottom", "left", "right", "middle", "center"]);
const LINKS: Record<string, { heads: Heads; dash?: "dashed" }> = {
  "->": { heads: "end" },
  "-->": { heads: "end", dash: "dashed" },
  "<-": { heads: "start" },
  "<->": { heads: "both" },
  "--": { heads: "none" },
};

/**
 * One look for every sketch (D143): one stroke width, one type scale (shapes' and links' labels the same size), and the
 * same room inside every box fitted to its label.
 */
const STROKE = 1.25;
const THIN = 0.9;
const THICK = 2.25;
const TEXT = 12;
const TEXT_SMALL = 11;
const TEXT_LARGE = 15;
const PAD_ACROSS = 12;
const PAD_DOWN = 7;

const RESERVED = new Set([...SHAPES, ...MOTIONS, ...ARRANGE, "def", "repeat", "group", "size", "title", "alt", "step", "sketchy", "use", "let", "layout"]);
const DEFAULT_DURATION: Record<string, number> = {
  draw: 1,
  fadein: 0.6,
  fadeout: 0.6,
  move: 0.8,
  along: 1.5,
  rotate: 0.8,
  scale: 0.5,
  pulse: 0.6,
  highlight: 1.2,
  flow: 1.5,
  wait: 0.5,
};

interface SourceLine {
  text: string;
  line: number;
  indent: number;
}

interface Def {
  params: string[];
  body: SourceLine[];
  /** The library it is from, if any: its body finds the defs of that library first. */
  library?: string;
}

/** Where a statement is being read: inside which instances (for names) and with what `$` bindings. */
interface Scope {
  prefix: string;
  /** A `let` adds to its own scope's bindings. */
  bindings: Map<string, Token>;
  depth: number;
  /** The items made directly in this scope, for its instance's group. */
  made: string[];
  /** Inside a library's def: the library, whose defs its lines use first. */
  library?: string;
  /** The def's inputs the line using it left out: `len($label)` reads one as 0 characters. */
  leftOut?: ReadonlySet<string>;
}

class Reader {
  scene: Scene = { width: 200, height: 120, items: [], placements: [], motions: [], steps: [""], problems: [] };
  byName = new Map<string, Item>();
  defs = new Map<string, Def>();
  step = 0;
  statements = 0;
  motionCount = 0;
  stepSeconds = new Map<number, number>();
  lookups = 0;
  reported = new Set<string>();
  auto = 0;
  line = 0;
  full = false;
  /** What `layout` lines have laid out: each shape once, and all of them together at most `LIMITS.items`. */
  laidOut = new Set<string>();
  laidOutCount = 0;
  layoutAll = false;
  /** The libraries brought in by `use`, each read once. */
  used = new Set<string>();
  /** Each library's own defs, by library, once it is used. */
  libraryDefs = new Map<string, Map<string, Def>>();
  /** The library being read, while it is: its defs go to its own table. */
  readingLibrary: string | undefined;

  problem(message: string): void {
    if (this.scene.problems.length < 50) this.scene.problems.push({ line: this.line, message });
  }

  /** True, with a note, when a scope would see more `$` names than the limit. */
  tooManyBindings(count: number): boolean {
    if (count <= LIMITS.bindings) return false;
    this.limitReached(`a sketch has at most ${LIMITS.bindings} $ names in reach at once (lets, def inputs and repeat counters)`);
    return true;
  }

  /** A limit reached is said once, not on every line after it. */
  limitReached(message: string): void {
    if (this.reported.has(message)) return;
    this.reported.add(message);
    this.problem(message);
  }

  /** Runs a list of lines, opening `def` and `repeat` blocks. */
  block(lines: SourceLine[], scope: Scope): void {
    for (let i = 0; i < lines.length && this.statements <= LIMITS.statements; i++) {
      const head = lines[i]!;
      const body: SourceLine[] = [];
      while (i + 1 < lines.length && lines[i + 1]!.indent > head.indent) body.push(lines[++i]!);
      this.line = head.line;
      const opener = /^(def|repeat)\b(.*?):\s*(.*)$/.exec(head.text);
      if (opener) {
        const inline = opener[3] ? splitStatements(opener[3]).map((text) => ({ text, line: head.line, indent: head.indent + 1 })) : [];
        if (opener[1] === "def") this.define(opener[2]!, [...inline, ...body]);
        else this.repeat(opener[2]!, [...inline, ...body], scope);
        continue;
      }
      if (body.length) this.problem("only def and repeat lines have indented lines under them");
      // A title, alt or step caption is the rest of its line, `#` and `;` included.
      const header = scope.depth === 0 ? /^(title|alt|step)\s*(?::\s*(.*))?$/.exec(head.text) : null;
      if (header) {
        if (++this.statements > LIMITS.statements) return this.limitReached(`a sketch is read up to ${LIMITS.statements} statements`);
        this.header(header[1]!, header[2] ?? "");
        continue;
      }
      for (const text of splitStatements(head.text)) this.statement(text, scope);
    }
  }

  define(header: string, body: SourceLine[]): void {
    const words = header.trim().split(/\s+/);
    const name = words[0] ?? "";
    if (!/^[A-Za-z_]\w*$/.test(name) || RESERVED.has(name)) return this.problem(`"${name}" can't be the name of a def`);
    const params = words.slice(1).map((p) => p.replace(/^\$/, ""));
    if (params.some((p) => !/^[A-Za-z_]\w*$/.test(p))) return this.problem("a def's inputs are names: def box $label $colour:");
    if (this.tooManyBindings(params.length)) return;
    if (this.readingLibrary) {
      this.libraryDefs.get(this.readingLibrary)!.set(name, { params, body, library: this.readingLibrary });
      return;
    }
    this.defs.set(name, { params, body });
  }

  repeat(header: string, body: SourceLine[], scope: Scope): void {
    const m = /^\s*\$?([A-Za-z_]\w*)\s+(\S+?)\.\.(\S+?)(?:\s+by\s+(\S+))?\s*$/.exec(header);
    if (!m) return this.problem("write a repeat as: repeat $i 1..5:");
    const bounds = [m[2]!, m[3]!, m[4] ?? "1"].map((t) => {
      const tokens = lex(t, scope.bindings, scope.leftOut);
      return Array.isArray(tokens) && tokens.length === 1 && tokens[0]!.t === "num" ? tokens[0]!.v : NaN;
    });
    const [from, to, by] = bounds as [number, number, number];
    if (![from, to, by].every(Number.isFinite) || by === 0) return this.problem("a repeat counts between two numbers");
    const count = Math.floor((to - from) / by) + 1;
    if (count > LIMITS.repeat) return this.problem(`a repeat runs at most ${LIMITS.repeat} times`);
    for (let k = 0; k < count; k++) {
      // Each pass counts, so repeats inside repeats can't run on without making anything.
      if (++this.statements > LIMITS.statements) return this.limitReached(`a sketch is read up to ${LIMITS.statements} statements`);
      const bindings = new Map(scope.bindings);
      bindings.set(m[1]!, { t: "num", v: from + k * by });
      if (this.tooManyBindings(bindings.size)) return;
      this.block(body, { ...scope, bindings });
    }
  }

  statement(text: string, scope: Scope): void {
    if (++this.statements > LIMITS.statements) return this.limitReached(`a sketch is read up to ${LIMITS.statements} statements`);
    const binding = /^let\s+\$?([A-Za-z_]\w*)\s*=(.+)$/.exec(text);
    if (binding) return this.bind(binding[1]!, binding[2]!, scope);
    const tokens = lex(text, scope.bindings, scope.leftOut);
    if (typeof tokens === "string") return this.problem(tokens);
    if (tokens.some((t) => t.t === "tup") && !this.isThreeLine(tokens, scope)) return this.problem("a point is two numbers here: (x, y)");
    const first = word(tokens[0]);
    if (first === "size") return this.size(tokens);
    // The hand-drawn look is gone (D143): a sketch that still asks for it is drawn as any other.
    if (first === "sketchy" && tokens.length === 1) return;
    if (first === "use") return this.use(tokens.slice(1), scope);
    if (first && MOTIONS.has(first)) return this.motionLine(tokens, scope);
    if (first && ARRANGE.has(first)) return this.arrange(tokens, scope);
    if (first === "layout") return this.layoutLine(tokens, scope);
    if (first && BESIDE.has(word(tokens[1]) ?? "") && !SHAPES.has(first) && first !== "views") return this.beside(tokens, scope);

    let name: string | undefined;
    let rest = tokens;
    if (tokens[1]?.t === "op" && tokens[1].v === "=") {
      name = first;
      if (!name || !/^[A-Za-z_]\w*$/.test(name) || RESERVED.has(name)) return this.problem(`"${name ?? ""}" can't be a name`);
      rest = tokens.slice(2);
    }
    const kind = word(rest[0]);
    if (rest.some((t) => t.t === "op" && t.v in LINKS)) return this.links(name, rest, scope);
    if (kind && this.isThreeLine(tokens, scope)) return this.three(name, kind, rest.slice(1), scope);
    if (kind === "group") return this.group(name, rest.slice(1), scope);
    const def = kind ? this.defFor(kind, scope) : undefined;
    if (def) return this.instance(name, def, rest.slice(1), scope);
    if (kind && SHAPES.has(kind)) return this.shape(name, kind, rest.slice(1), scope);
    this.problem(`"${kind ?? text}" isn't a shape, a motion or a def`);
  }

  /**
   * `use chemistry`: the library's defs, read from its text by this same reader. A library is defs only, so reading it
   * costs no statements (its lines count when its defs are used) and doesn't count against the writer's lines; each
   * library is read once a sketch, so the work it adds is bounded by the libraries' own size.
   */
  use(tokens: Token[], scope: Scope): void {
    if (scope.depth > 0) return this.problem("use goes at the top of a sketch, not inside a def");
    if (!tokens.length) return this.problem(`use names a library: ${Object.keys(LIBRARIES).join(", ")}`);
    for (const t of tokens) {
      const name = word(t) ?? describe(t);
      const text = libraryText(name);
      if (text === undefined) this.problem(`there is no library "${name}"; there are ${Object.keys(LIBRARIES).join(", ")}`);
      else if (!this.used.has(name)) this.readLibrary(name, text);
    }
  }

  /**
   * Reads a library into its own table, its lines numbered as the `use` line (a note from it is about that line), then
   * offers its defs by name, except its helpers (`_arm`) and a name the writer's own def already has.
   */
  readLibrary(name: string, text: string): void {
    this.used.add(name);
    this.libraryDefs.set(name, new Map());
    const line = this.line;
    const lines = sourceLines(text).map((l) => ({ ...l, line }));
    this.readingLibrary = name;
    this.block(lines, { prefix: "", bindings: new Map(), depth: 0, made: [] });
    this.readingLibrary = undefined;
    this.line = line;
    const kept: string[] = [];
    for (const [defName, def] of this.libraryDefs.get(name)!) {
      if (defName.startsWith("_")) continue;
      if (this.defs.has(defName)) kept.push(defName);
      else this.defs.set(defName, def);
    }
    if (kept.length) this.problem(`${name}'s ${kept.join(", ")} isn't used: the name is already a def here`);
  }

  /** The def a name means here: inside a library's def, that library's own first; else the sketch's. */
  defFor(name: string, scope: Scope): Def | undefined {
    const own = scope.library ? this.libraryDefs.get(scope.library)?.get(name) : undefined;
    return own ?? this.defs.get(name);
  }

  /** A line that starts (after any `name =`) with a 3D word that isn't the name of a def. */
  isThreeLine(tokens: Token[], scope: Scope): boolean {
    const named = tokens[1]?.t === "op" && tokens[1].v === "=";
    const lead = word(tokens[named ? 2 : 0]);
    return !!lead && THREE_WORDS.has(lead) && !this.defFor(lead, scope);
  }

  three(name: string | undefined, kind: string, args: Token[], scope: Scope): void {
    if (name) return this.problem("3D shapes can't be named yet");
    if (scope.depth > 0) return this.problem("3D shapes can't be inside a def yet");
    readThree(this.scene, kind, args, (m) => this.problem(m));
  }

  /** `let $p = polar((0, 0), 30, 90)`: a number or point worked out once, for the lines after it in its scope. */
  bind(name: string, text: string, scope: Scope): void {
    const added = scope.bindings.has(name) ? 0 : 1;
    if (this.tooManyBindings(scope.bindings.size + added)) return;
    try {
      scope.bindings.set(name, computed(text, scope.bindings, scope.leftOut));
    } catch (e) {
      this.problem((e as Error).message);
    }
  }

  header(kind: string, value: string): void {
    const text = cleanLabel(value);
    if (kind === "title") this.scene.title = text;
    else if (kind === "alt") this.scene.alt = text;
    else if (this.step + 1 >= LIMITS.steps) this.problem(`a sketch has at most ${LIMITS.steps} steps`);
    else {
      // The first `step` line names step 0 when nothing came before it.
      const empty = this.scene.items.length === 0 && this.scene.motions.length === 0 && this.step === 0;
      if (!empty) this.step++;
      this.scene.steps[this.step] = text;
    }
  }

  size(tokens: Token[]): void {
    const nums = tokens.filter((t) => t.t === "num").map((t) => t.v as number);
    const [w, h] = nums;
    if (w === undefined || h === undefined || w <= 0 || h <= 0 || w > LIMITS.size || h > LIMITS.size) {
      return this.problem(`size is two numbers up to ${LIMITS.size}: size 200 120`);
    }
    this.scene.width = w;
    this.scene.height = h;
  }

  /** The full name of a name written in a scope: its own instance's item if it has one, else the name itself. */
  resolve(name: string, scope: Scope): string | undefined {
    const local = scope.prefix + name;
    if (this.byName.has(local)) return local;
    if (this.byName.has(name)) return name;
    return undefined;
  }

  /** Names written in a list, with `cell*` for every name that starts with `cell`. */
  names(tokens: Token[], scope: Scope): string[] {
    const out = new Set<string>();
    for (const t of tokens) {
      if (t.t !== "word") continue;
      this.lookups += t.v.endsWith("*") ? this.scene.items.length + 1 : 1;
      if (this.lookups > LIMITS.lookups) {
        this.limitReached(`a sketch looks up at most ${LIMITS.lookups} names`);
        return [];
      }
      if (t.v.endsWith("*")) {
        const start = scope.prefix + t.v.slice(0, -1);
        for (const it of this.scene.items) if (it.name.startsWith(start) && !it.name.slice(start.length).includes(".")) out.add(it.name);
        continue;
      }
      const full = this.resolve(t.v, scope);
      if (full) out.add(full);
      else this.problem(`nothing is named "${t.v}"`);
    }
    return [...out];
  }

  add(item: Item, scope: Scope): void {
    if (this.scene.items.length >= LIMITS.items) {
      if (!this.full) this.problem(`a sketch has at most ${LIMITS.items} shapes`);
      this.full = true;
      return;
    }
    if (this.byName.has(item.name)) return this.problem(`"${item.name}" is used twice`);
    this.scene.items.push(item);
    this.byName.set(item.name, item);
    scope.made.push(item.name);
  }

  autoName(): string {
    return `_${++this.auto}`;
  }

  shape(name: string | undefined, kind: string, tokens: Token[], scope: Scope): void {
    const nums: number[] = [];
    const pts: Pt[] = [];
    let i = 0;
    for (; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.t === "num" && !t.unit) nums.push(t.v);
      else if (t.t === "pt") pts.push(t.v);
      else break;
    }
    const style = defaultStyle(kind);
    const mods = this.modifiers(tokens.slice(i), style, kind === "path");
    if (!mods) return;
    let shape = this.geometry(kind, nums, pts, mods);
    if (!shape) return;
    if (mods.bond) {
      if (shape.kind !== "line" || shape.pts.length !== 2) return this.problem("wedge and hash are for a line between two points");
      shape = bondShape(shape.pts, mods.bond, style);
    }
    // An angle mark sits at its vertex.
    const at = kind === "angle" && !mods.at ? pts[1] : mods.at;
    const item: Item = {
      name: scope.prefix + (name ?? this.autoName()),
      shape,
      style,
      label: mods.label,
      x: at?.[0] ?? 0,
      y: at?.[1] ?? 0,
      placed: !!at || scope.depth > 0 || writtenInPlace(kind, shape),
      step: this.step,
    };
    fitToLabel(item, nums.length > 0);
    this.add(item, scope);
  }

  geometry(kind: string, nums: number[], pts: Pt[], mods: Modifiers): Shape | undefined {
    const positive = nums.every((n) => n > 0);
    if (!positive && kind !== "arc") return void this.problem(`a ${kind}'s sizes are positive numbers`);
    switch (kind) {
      case "rect":
        return { kind: "rect", w: nums[0] ?? 0, h: nums[1] ?? nums[0] ?? 0 };
      case "circle":
        return { kind: "circle", r: nums[0] ?? 0 };
      case "ellipse":
        return { kind: "ellipse", rx: nums[0] ?? 20, ry: nums[1] ?? 12 };
      case "dot":
        return { kind: "dot", r: nums[0] ?? 2.5 };
      case "text":
        // An empty label (a def's label input given as "") draws nothing, and isn't a mistake.
        if (mods.label === "") return undefined;
        if (!mods.label) return void this.problem('text needs its words in quotes: text "Hello"');
        return { kind: "text" };
      case "arc": {
        const [r, from, to] = nums;
        if (r === undefined || r <= 0 || from === undefined || to === undefined) return void this.problem("an arc is: arc radius from to (degrees)");
        return { kind: "arc", r, from, to };
      }
      case "regular": {
        const sides = nums[0] ?? 0;
        const r = nums[1] ?? (mods.side ? radiusForSide(sides, mods.side) : 0);
        const fits = Number.isInteger(sides) && sides >= 3 && sides <= LIMITS.sides && r > 0 && r <= NUMBER_LIMIT;
        if (!fits) return void this.problem(`a regular shape is: regular sides radius, or regular sides side length (3 to ${LIMITS.sides} sides, radius up to ${NUMBER_LIMIT})`);
        return { kind: "poly", pts: regularPoints(sides, r), heads: "none" };
      }
      case "angle": {
        const arc = pts.length === 3 ? angleArc(pts[0]!, pts[1]!, pts[2]!) : undefined;
        if (!arc) return void this.problem("an angle mark is: angle (a) (vertex) (b), two arms with length, then its radius if you like");
        return { kind: "arc", r: nums[0] ?? 10, ...arc };
      }
      case "path": {
        if (!mods.path) return void this.problem('a path needs its steps in quotes: path "M 0 0 L 10 10"');
        const steps = parsePath(mods.path);
        if (typeof steps === "string") return void this.problem(steps);
        return { kind: "path", steps };
      }
      default: {
        const least = kind === "poly" ? 3 : 2;
        if (pts.length < least) return void this.problem(`a ${kind} needs at least ${least} points`);
        if (pts.length > LIMITS.points) return void this.problem(`a ${kind} has at most ${LIMITS.points} points`);
        const heads: Heads = kind === "arrow" ? (mods.both ? "both" : "end") : "none";
        return { kind: kind === "arrow" ? "line" : (kind as "line" | "curve" | "poly"), pts, heads };
      }
    }
  }

  modifiers(tokens: Token[], style: Style, wantsPath = false): Modifiers | undefined {
    const mods: Modifiers = {};
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.t === "str") {
        if (wantsPath && mods.path === undefined) mods.path = t.v;
        else if (mods.label === undefined) mods.label = cleanLabel(t.v);
        continue;
      }
      const w = word(t);
      const next = tokens[i + 1];
      if (w === "at" && next?.t === "pt") {
        mods.at = next.v;
        i++;
      } else if (w && isColour(w)) style.stroke = w;
      else if (w === "fill") {
        const c = word(next);
        if (c && isColour(c)) {
          style.fill = c;
          i++;
        } else style.fill = "tint";
      } else if (w === "thin") style.width = THIN;
      else if (w === "thick") style.width = THICK;
      else if (w === "dashed" || w === "dotted") style.dash = w;
      else if (w === "round") style.round = true;
      else if (w === "bold") style.bold = true;
      else if (w === "small") style.textSize = TEXT_SMALL;
      else if (w === "large") style.textSize = TEXT_LARGE;
      else if (w === "both") mods.both = true;
      else if (w === "wedge" || w === "hash") mods.bond = w;
      else if (w === "side" && next?.t === "num" && next.v > 0) {
        mods.side = next.v;
        i++;
      }
      else if (w === "curved" || w === "square" || w === "straight") mods.route = w;
      else if (w === "opacity" && next?.t === "num") {
        style.opacity = clamp(next.v, 0, 1);
        i++;
      } else this.problem(`"${describe(t)}" was left out: it isn't a style`);
    }
    return mods;
  }

  links(name: string | undefined, tokens: Token[], scope: Scope): void {
    const ends: string[] = [];
    const ops: string[] = [];
    let i = 0;
    for (; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.t === "op" && t.v in LINKS) ops.push(t.v);
      else if (t.t === "word" && ends.length === ops.length) ends.push(t.v);
      else break;
    }
    if (ends.length < 2 || ends.length !== ops.length + 1) return this.problem("a link joins two names: a -> b");
    const full = ends.map((v) => this.names([{ t: "word", v }], scope)[0]);
    if (full.some((f) => !f)) return;
    if (full.some((f, k) => k > 0 && f === full[k - 1])) return this.problem("a link joins two different things");
    const style = defaultStyle("link");
    const mods = this.modifiers(tokens.slice(i), style);
    if (!mods) return;
    ops.forEach((op, k) => {
      const kind = LINKS[op]!;
      const linkStyle = { ...style, dash: kind.dash ?? style.dash };
      const linkName = name && ops.length === 1 ? scope.prefix + name : scope.prefix + (name ? `${name}${k + 1}` : this.autoName());
      this.add(
        {
          name: linkName,
          shape: { kind: "link", from: full[k]!, to: full[k + 1]!, heads: kind.heads, route: mods.route ?? "straight", pts: [] },
          style: linkStyle,
          label: mods.label,
          x: 0,
          y: 0,
          placed: true,
          step: this.step,
        },
        scope,
      );
    });
  }

  group(name: string | undefined, tokens: Token[], scope: Scope): void {
    if (!name) return this.problem("a group needs a name: g = group a b");
    const members = this.names(tokens, scope);
    this.add({ name: scope.prefix + name, shape: { kind: "group", members, instance: false }, style: defaultStyle("group"), x: 0, y: 0, placed: true, step: this.step }, scope);
  }

  instance(name: string | undefined, def: Def, tokens: Token[], scope: Scope): void {
    if (scope.depth >= LIMITS.depth) return this.problem(`defs can be used inside each other ${LIMITS.depth} deep at most`);
    const atIndex = tokens.findIndex((t) => word(t) === "at");
    const args = atIndex < 0 ? tokens : tokens.slice(0, atIndex);
    const at = atIndex < 0 ? undefined : tokens[atIndex + 1];
    if (atIndex >= 0 && (at?.t !== "pt" || tokens.length > atIndex + 2)) return this.problem("after a def's inputs only `at (x, y)` can follow");
    const bindings = new Map(scope.bindings);
    const leftOut = new Set(scope.leftOut);
    def.params.forEach((p, k) => {
      const arg = args[k];
      if (arg) {
        bindings.set(p, arg);
        leftOut.delete(p);
      } else if (!bindings.has(p)) leftOut.add(p);
    });
    if (this.tooManyBindings(bindings.size)) return;
    const full = scope.prefix + (name ?? this.autoName());
    const inner: Scope = { prefix: `${full}.`, bindings, depth: scope.depth + 1, made: [], library: def.library, leftOut };
    const line = this.line;
    // A library's lines are noted on the line that used its def, not on lines of the library's own text.
    const body = def.library ? def.body.map((l) => ({ ...l, line })) : def.body;
    this.block(body, inner);
    this.line = line;
    const members = inner.made.filter((m) => !m.slice(inner.prefix.length).includes("."));
    // A library's def given points and drawn only at points (a bond between two atoms) stays where they are, as a
    // line does; any other def is placed like a shape.
    const givenPoints = args.some((t) => t.t === "pt");
    const inPlace = def.library !== undefined && givenPoints && this.drawnAtPoints(members);
    this.add({ name: full, shape: { kind: "group", members, instance: true }, style: defaultStyle("group"), x: 0, y: 0, placed: scope.depth > 0 || inPlace, step: this.step }, scope);
    const group = this.byName.get(full);
    if (group && at?.t === "pt") {
      group.placed = true;
      moveBy(group, at.v, this.byName);
    }
  }

  /** Whether every part these items draw is a shape given by points (a line, a wedge, a hash), drawn where written. */
  drawnAtPoints(names: string[]): boolean {
    const parts = names.flatMap((n) => {
      const item = this.byName.get(n);
      return item ? [...leaves(item, this.byName)] : [];
    });
    return parts.length > 0 && parts.every((it) => "pts" in it.shape || it.shape.kind === "path");
  }

  beside(tokens: Token[], scope: Scope): void {
    const subject = this.names([tokens[0]!], scope)[0];
    const side = word(tokens[1])!;
    const rest = side === "inside" || side === "between" ? tokens.slice(2) : tokens.slice(word(tokens[2]) === "of" ? 3 : 2);
    const gapAt = rest.findIndex((t) => word(t) === "gap");
    const gapToken = gapAt >= 0 ? rest[gapAt + 1] : undefined;
    const gap = gapToken?.t === "num" ? gapToken.v : 12;
    const anchors = this.names(gapAt >= 0 ? rest.slice(0, gapAt) : rest, scope);
    if (!subject) return;
    if (side === "between") {
      if (anchors.length !== 2) return this.problem("between takes two names: c between a b");
      this.scene.placements.push({ kind: "between", subject, a: anchors[0]!, b: anchors[1]! });
    } else if (anchors.length !== 1) this.problem(`${side} takes one name`);
    else if (side === "inside") this.scene.placements.push({ kind: "inside", subject, anchor: anchors[0]! });
    else this.scene.placements.push({ kind: "beside", subject, side: side as "right", anchor: anchors[0]!, gap });
    this.markPlaced(subject);
  }

  arrange(tokens: Token[], scope: Scope): void {
    const kind = word(tokens[0])!;
    let gap = 12;
    let at: Pt | undefined;
    let r: number | undefined;
    let columns = 0;
    let edge: Edge | undefined;
    const nameTokens: Token[] = [];
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i]!;
      const next = tokens[i + 1];
      const w = word(t);
      if (w === "gap" && next?.t === "num") gap = next.v;
      else if (w === "at" && next?.t === "pt") at = next.v;
      else if (w === "r" && next?.t === "num") r = next.v;
      else if (kind === "grid" && t.t === "num" && !columns) {
        columns = Math.max(1, Math.round(t.v));
        continue;
      } else if (kind === "align" && w && EDGES.has(w)) {
        edge = w as Edge;
        continue;
      } else {
        nameTokens.push(t);
        continue;
      }
      i++;
    }
    const names = this.names(nameTokens, scope);
    if (names.length < 1) return this.problem(`${kind} needs names`);
    let placement: Placement;
    if (kind === "align") placement = { kind: "align", names, edge: edge ?? "middle" };
    else if (kind === "grid") placement = { kind: "grid", names, columns: columns || Math.ceil(Math.sqrt(names.length)), gap, at };
    else if (kind === "ring") placement = { kind: "ring", names, r, at };
    else placement = { kind: kind as "row", names, gap, at };
    this.scene.placements.push(placement);
    const anchored = kind === "align" || ((kind === "row" || kind === "column" || kind === "grid") && !at);
    for (const n of anchored ? names.slice(1) : names) this.markPlaced(n);
  }

  /** `layout graph` or `layout tree`, with `down` or `right`, `gap`, `at`, and the names to lay out (if not, every linked shape with no place). */
  layoutLine(tokens: Token[], scope: Scope): void {
    if (scope.depth > 0) return this.problem("layout can't be used inside a def; lay out the instances instead");
    const kind = word(tokens[1]);
    if (kind !== "graph" && kind !== "tree") return this.problem("layout is: layout graph, or layout tree");
    let dir: "down" | "right" = kind === "tree" ? "down" : "right";
    let gap = 20;
    let at: Pt | undefined;
    const nameTokens: Token[] = [];
    for (let i = 2; i < tokens.length; i++) {
      const t = tokens[i]!;
      const next = tokens[i + 1];
      const w = word(t);
      if (w === "down" || w === "right") dir = w;
      else if (w === "gap" && next?.t === "num") {
        gap = clamp(next.v, 0, 200);
        i++;
      } else if (w === "at" && next?.t === "pt") {
        at = next.v;
        i++;
      } else nameTokens.push(t);
    }
    const names = nameTokens.length ? this.names(nameTokens, scope) : [];
    if (nameTokens.length && !names.length) return;
    if (!this.countLayout(names)) return;
    this.scene.placements.push({ kind: "graph", tree: kind === "tree", dir, names, gap, at });
    for (const n of names) this.markPlaced(n);
  }

  /** Whether a `layout` line has something new to lay out, within the cap; says why not if it hasn't. */
  countLayout(names: string[]): boolean {
    if (!names.length) {
      if (this.layoutAll) {
        this.limitReached("a layout line whose shapes are already laid out is left out");
        return false;
      }
      this.layoutAll = true;
      return true;
    }
    if (names.every((n) => this.laidOut.has(n))) {
      this.limitReached("a layout line whose shapes are already laid out is left out");
      return false;
    }
    if (this.laidOutCount + names.length > LIMITS.items) {
      this.limitReached(`layout lines lay out at most ${LIMITS.items} shapes in all`);
      return false;
    }
    this.laidOutCount += names.length;
    for (const n of names) this.laidOut.add(n);
    return true;
  }

  markPlaced(name: string): void {
    const item = this.byName.get(name);
    if (item) item.placed = true;
  }

  motionLine(tokens: Token[], scope: Scope): void {
    const parts: Token[][] = [[]];
    for (const t of tokens) {
      if (t.t === "op" && t.v === "&") parts.push([]);
      else parts[parts.length - 1]!.push(t);
    }
    const motions = parts.map((p) => this.motion(p, scope)).filter((m): m is Motion => !!m);
    if (!motions.length) return;
    if (this.motionCount + motions.length > LIMITS.motions) return this.problem(`a sketch has at most ${LIMITS.motions} motions`);
    const seconds = (this.stepSeconds.get(this.step) ?? 0) + Math.max(...motions.map((m) => m.dur));
    if (seconds > LIMITS.stepSeconds) return this.problem(`a step's motion lasts at most ${LIMITS.stepSeconds} seconds`);
    this.stepSeconds.set(this.step, seconds);
    this.motionCount += motions.length;
    this.scene.motions.push({ step: this.step, motions });
  }

  motion(tokens: Token[], scope: Scope): Motion | undefined {
    let verb = word(tokens[0]) ?? "";
    let rest = tokens.slice(1);
    if (verb === "fade") {
      const dir = word(rest[0]);
      verb = dir === "out" ? "fadeout" : "fadein";
      if (dir === "in" || dir === "out") rest = rest.slice(1);
    }
    const timed = rest.findIndex((t) => t.t === "num" && !!t.unit);
    const timeToken = timed >= 0 ? rest[timed] : undefined;
    let dur = DEFAULT_DURATION[verb] ?? 0.8;
    if (timeToken?.t === "num") {
      dur = clamp(timeToken.unit === "ms" ? timeToken.v / 1000 : timeToken.v, 0, LIMITS.seconds);
      rest = rest.filter((_, k) => k !== timed);
    }
    if (verb === "wait") return { verb, targets: [], dur };
    if (verb === "flow") return this.flow(rest, scope, dur);

    const keyAt = rest.findIndex((t) => t.t !== "word" || ["to", "by", "about", "along"].includes(t.v));
    const targets = this.names(keyAt < 0 ? rest : rest.slice(0, keyAt), scope);
    const args = keyAt < 0 ? [] : rest.slice(keyAt);
    if (!targets.length) return void this.problem(`${verb} needs the name of something drawn`);
    const key = word(args[0]);
    switch (verb) {
      case "draw":
      case "fadein":
      case "fadeout":
      case "pulse":
      case "highlight":
        return { verb, targets, dur };
      case "move":
        if (key === "along") return this.along(targets, args.slice(1), scope, dur);
        if (key === "by" && args[1]?.t === "pt") return { verb, targets, by: args[1].v, dur };
        if (key === "to" && args[1]?.t === "pt") return { verb, targets, to: args[1].v, dur };
        if (key === "to" && args[1]?.t === "word") {
          const toItem = this.names([args[1]], scope)[0];
          return toItem ? { verb, targets, toItem, dur } : undefined;
        }
        return void this.problem("move is: move a to (x, y), move a by (dx, dy), move a to b, or move a along c");
      case "along":
        return this.along(targets.slice(0, 1), targets.length > 1 ? [{ t: "word", v: targets[1]! }] : args, scope, dur);
      case "rotate": {
        const angle = args[0]?.t === "num" ? args[0].v : NaN;
        if (!Number.isFinite(angle)) return void this.problem("rotate is: rotate a 90 (degrees), optionally about (x, y)");
        const about = word(args[1]) === "about" && args[2]?.t === "pt" ? args[2].v : undefined;
        return { verb, targets, angle, about, dur };
      }
      case "scale": {
        const factor = args[0]?.t === "num" ? args[0].v : NaN;
        if (!(factor > 0 && factor <= 10)) return void this.problem("scale is: scale a 1.5");
        return { verb, targets, factor, dur };
      }
    }
    return undefined;
  }

  along(targets: string[], args: Token[], scope: Scope, dur: number): Motion | undefined {
    const path = this.names(args.slice(0, 1), scope)[0];
    if (!path) return void this.problem("along needs the name of a line, curve or path");
    return { verb: "along", targets, path, dur };
  }

  flow(tokens: Token[], scope: Scope, dur: number): Motion | undefined {
    const words = tokens.filter((t) => t.t === "word" && !isColour(t.v));
    const colour = tokens.map(word).find((w): w is Colour => !!w && isColour(w)) ?? "orange";
    const chain = this.names(words, scope);
    if (chain.length < 1 || chain.length !== words.length) return void this.problem("flow is: flow a -> b -> c, or flow with a link's name");
    const dot = this.autoName();
    const style = { ...defaultStyle("dot"), stroke: colour };
    this.add({ name: dot, shape: { kind: "dot", r: 3 }, style, x: 0, y: 0, placed: true, step: this.step, hidden: true }, scope);
    return { verb: "flow", targets: [dot], chain, dot, dur };
  }
}

interface Modifiers {
  at?: Pt;
  label?: string;
  path?: string;
  both?: boolean;
  route?: Route;
  /** A regular shape's side length. */
  side?: number;
  bond?: "wedge" | "hash";
}

function word(t: Token | undefined): string | undefined {
  return t?.t === "word" ? t.v : undefined;
}

function describe(t: Token): string {
  if (t.t === "pt") return `(${t.v[0]}, ${t.v[1]})`;
  return String(t.v);
}

function isColour(w: string): w is Colour {
  return (COLOURS as readonly string[]).includes(w);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function defaultStyle(kind: string): Style {
  return { stroke: "ink", width: STROKE, opacity: 1, round: false, bold: false, textSize: TEXT, fill: kind === "dot" ? "tint" : undefined };
}

/** Shapes given by points are drawn where they are written; a regular shape and the rest are placed by layout. */
function writtenInPlace(kind: string, shape: Shape): boolean {
  if (kind === "regular") return false;
  return "pts" in shape || shape.kind === "path";
}

/** A wedge (a solid triangle, so its style is filled) or a hash (strokes across) from a line's first point to its second. */
function bondShape(pts: Pt[], bond: "wedge" | "hash", style: Style): Shape {
  // Wide enough at its far end to read as a solid wedge beside a bond's thin line.
  const width = 3 + style.width * 3;
  if (bond === "hash") return { kind: "path", steps: hashSteps(pts[0]!, pts[1]!, width) };
  style.fill = "solid";
  return { kind: "poly", pts: wedgePoints(pts[0]!, pts[1]!, width), heads: "none" };
}

/** A rect, circle or ellipse given no size is made to fit its label, its long label wrapped, with the same room around it. */
function fitToLabel(item: Item, sized: boolean): void {
  if (sized) return;
  const [w, h] = labelSize(item);
  const s = item.shape;
  if (s.kind === "rect") {
    s.w = Math.max(40, w + 2 * PAD_ACROSS);
    s.h = h + 2 * PAD_DOWN;
  } else if (s.kind === "circle") s.r = Math.max(12, Math.max(w, h) / 2 + PAD_DOWN + 2);
}

function sourceLines(text: string): SourceLine[] {
  return text
    .split(/\r?\n/)
    .map((raw, k) => ({ text: raw.trim(), line: k + 1, indent: raw.length - raw.trimStart().length }))
    .filter((l) => l.text && !l.text.startsWith("#"));
}

/** Reads a sketch. Positions are filled in by `layout`. */
export function parse(text: string): Scene {
  const reader = new Reader();
  if (text.length > LIMITS.text) {
    reader.problem(`a sketch is at most ${LIMITS.text} characters`);
    return reader.scene;
  }
  const lines = sourceLines(text);
  if (lines.length > LIMITS.lines) reader.problem(`a sketch is read up to ${LIMITS.lines} lines`);
  reader.block(lines.slice(0, LIMITS.lines), { prefix: "", bindings: new Map(), depth: 0, made: [] });
  return reader.scene;
}
