import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderFigure } from "./index.ts";

/**
 * Every figure must be XML an XML reader accepts, not only markup a browser forgives: the player reads it strictly,
 * and so does anything that embeds a figure in a document. There is no XML reader in this package's dependencies,
 * so the rules that matter are checked here by hand.
 */

const NAME = "[A-Za-z_][A-Za-z0-9_.:-]*";
const ATTRIBUTE = new RegExp(`\\s+(${NAME})="([^"<]*)"|\\s+(${NAME})='([^'<]*)'`, "gy");
const ENTITY = /&(?!(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);)/;

/** What is wrong with `text` as an XML document, or nothing. */
export function xmlFault(text: string): string | undefined {
  const open: string[] = [];
  let at = 0;
  let roots = 0;
  while (at < text.length) {
    const next = text.indexOf("<", at);
    const between = text.slice(at, next === -1 ? text.length : next);
    if (ENTITY.test(between)) return `a bare & in text near ${at}`;
    if (between.includes("]]>")) return `"]]>" in text near ${at}`;
    if (open.length === 0 && between.trim() !== "") return `text outside the root near ${at}`;
    if (next === -1) break;
    if (text[next + 1] === "/") {
      const end = text.indexOf(">", next);
      const name = text.slice(next + 2, end).trim();
      if (open.pop() !== name) return `</${name}> closes nothing near ${next}`;
      at = end + 1;
      continue;
    }
    const tag = new RegExp(`<(${NAME})`, "y");
    tag.lastIndex = next;
    const opened = tag.exec(text);
    if (opened === null) return `not a tag near ${next}: ${text.slice(next, next + 30)}`;
    const name = opened[1]!;
    const seen = new Set<string>();
    ATTRIBUTE.lastIndex = tag.lastIndex;
    let cursor = tag.lastIndex;
    for (let found = ATTRIBUTE.exec(text); found !== null; found = ATTRIBUTE.exec(text)) {
      const attribute = found[1] ?? found[3]!;
      const value = found[2] ?? found[4]!;
      if (seen.has(attribute)) return `<${name}> has "${attribute}" twice near ${next}`;
      if (ENTITY.test(value)) return `a bare & in ${attribute} of <${name}> near ${next}`;
      seen.add(attribute);
      cursor = ATTRIBUTE.lastIndex;
    }
    const rest = /\s*(\/?)>/y;
    rest.lastIndex = cursor;
    const closed = rest.exec(text);
    if (closed === null) return `<${name}> is not well formed near ${cursor}: ${text.slice(cursor, cursor + 40)}`;
    if (open.length === 0) roots += 1;
    if (closed[1] === "") open.push(name);
    at = rest.lastIndex;
  }
  if (open.length > 0) return `<${open[open.length - 1]}> is never closed`;
  if (roots !== 1) return `${roots} root elements`;
  return undefined;
}

function readJson(text: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function specsIn(folder: string): { name: string; text: string }[] {
  const path = new URL(folder, import.meta.url).pathname;
  return readdirSync(path)
    .filter((file) => file.endsWith(".json") || file.endsWith(".txt"))
    .sort()
    .map((file) => ({ name: folder.replace("../examples/", "") + file, text: readFileSync(path + file, "utf8") }));
}

const EXAMPLES = [...specsIn("../examples/"), ...specsIn("../examples/motion/"), ...specsIn("../examples/live/")];

describe("the checker itself", () => {
  it("accepts XML and refuses what a browser would forgive", () => {
    expect(xmlFault('<svg a="1"><g b=\'2\'/><text>a &amp; b</text></svg>')).toBeUndefined();
    expect(xmlFault('<svg><use stroke-width="1" fill="none" stroke-width="2"/></svg>')).toContain("twice");
    expect(xmlFault("<svg><g></svg>")).toContain("closes nothing");
    expect(xmlFault("<svg><text>a & b</text></svg>")).toContain("bare &");
    expect(xmlFault("<svg a=1/>")).toContain("not well formed");
    expect(xmlFault("<svg/><svg/>")).toContain("2 root");
    expect(xmlFault("<svg><g>")).toContain("never closed");
  });
});

describe("every example, as XML", () => {
  it("has examples of every kind", () => {
    expect(EXAMPLES.length).toBeGreaterThan(40);
  });

  for (const example of EXAMPLES) {
    it(`${example.name} is strict XML in both themes, at a card's width and a phone's, with steps and without`, () => {
      // A model's first answer kept as text is not always JSON: the engine repairs it, and it has no steps.
      const spec = readJson(example.text);
      const still: unknown = spec === undefined ? example.text : { ...spec, steps: undefined, animate: undefined };
      const hasSteps = spec !== undefined && (spec["steps"] !== undefined || spec["animate"] === true);
      for (const theme of ["light", "dark"] as const) {
        for (const maxWidth of [680, 380]) {
          const variants: [string, unknown, object][] = [["still", still, {}]];
          if (hasSteps) {
            variants.push(["played", spec, {}], ["first step", spec, { step: 1 }], ["before", spec, { step: 0 }], ["panels", spec, { stepsAsPanels: true }]);
          }
          for (const [label, input, options] of variants) {
            const result = renderFigure(input, { theme, maxWidth, ...options });
            const where = `${example.name} ${label} ${theme} ${maxWidth}`;
            expect(result.ok, where).toBe(true);
            if (result.ok) expect(xmlFault(result.svg), where).toBeUndefined();
          }
        }
      }
    });
  }
});
