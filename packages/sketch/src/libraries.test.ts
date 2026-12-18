import { describe, expect, it } from "vitest";
import { itemOf } from "./gallery.test-helper.ts";
import { LIMITS, read, SKETCH_HELP } from "./index.ts";
import { LIBRARIES } from "./libraries.ts";

/** The defs a library offers (its helpers, starting with `_`, aren't). */
function defNames(text: string): string[] {
  return [...text.matchAll(/^def ([A-Za-z]\w*)/gm)].map((m) => m[1]!);
}

describe("use: libraries written in the language (SK6)", () => {
  it("reads each library with no problems and draws nothing until its defs are used", () => {
    for (const name of Object.keys(LIBRARIES)) {
      const scene = read(`use ${name}`);
      expect(scene.problems).toEqual([]);
      expect(scene.items).toEqual([]);
    }
  });

  it("keeps each library within a sketch's own limits, and teaches every def it offers in the help", () => {
    for (const text of Object.values(LIBRARIES)) {
      expect(text.length).toBeLessThan(LIMITS.text);
      expect(text.split("\n").length).toBeLessThan(LIMITS.lines);
      for (const def of defNames(text)) expect(SKETCH_HELP).toMatch(new RegExp(`\\b${def}\\b`));
    }
    for (const name of Object.keys(LIBRARIES)) expect(SKETCH_HELP).toContain(`use ${name}`);
  });

  it("draws every def of every library, given labels, with no problems", () => {
    for (const [name, text] of Object.entries(LIBRARIES)) {
      const lines = [`use ${name}`];
      for (const m of text.matchAll(/^def ([A-Za-z]\w*)((?: \$\w+)*):/gm)) {
        const inputs = m[2]!.trim().split(/\s+/).filter(Boolean);
        const args = inputs.map((p) => (p === "$a" ? "(0, 0)" : p === "$b" ? "(40, 30)" : '"X"'));
        lines.push(`${m[1]} ${args.join(" ")}`);
      }
      const scene = read(lines.join("\n"));
      expect(scene.problems, name).toEqual([]);
      expect(scene.items.length, name).toBeGreaterThan(defNames(text).length);
    }
  });

  it("notes an unknown library, and reads a library used twice once", () => {
    const scene = read("use chemistry chemistry\nuse chemistry\nuse alchemy\na = atom \"O\"");
    expect(scene.problems.map((p) => [p.line, p.message])).toEqual([[3, 'there is no library "alchemy"; there are systems, chemistry, circuits, biology']]);
    expect(itemOf(scene, "a").shape.kind).toBe("group");
    expect(read("use").problems[0]!.message).toMatch(/^use names a library/);
    expect(read("use constructor\nuse toString").problems.length).toBe(2);
  });

  it("keeps a def the writer made, and lets the writer's later def replace a library's", () => {
    const before = read('def atom $el: rect 10 10 "$el"\nuse chemistry\na = atom "O"');
    expect(before.items.find((it) => it.name.startsWith("a."))!.shape.kind).toBe("rect");
    const after = read('use chemistry\ndef atom $el: rect 10 10 "$el"\na = atom "O"');
    expect(after.items.find((it) => it.name.startsWith("a."))!.shape.kind).toBe("rect");
  });

  it("is used at the top of a sketch only, and can't be a name", () => {
    expect(read("def x:\n  use systems\nx").problems[0]!.message).toMatch(/top of a sketch/);
    const named = read('use = rect "A"');
    expect(named.items).toEqual([]);
    expect(named.problems.length).toBeGreaterThan(0);
  });

  it("doesn't eat the writer's budget: a library costs its use line, not its own lines or statements", () => {
    const lines = ["use systems chemistry circuits biology"];
    while (lines.length < LIMITS.lines - 1) lines.push("size 200 120");
    lines.push("last = dot");
    expect(read(lines.join("\n")).items.map((it) => it.name)).toEqual(["last"]);
    // 1,998 statements, then the last one the limit allows after the use line.
    const busy = "repeat $i 1..100:\n" + "  size 200 120\n".repeat(9) + "repeat $i 1..100:\n" + "  size 200 120\n".repeat(8) + "repeat $i 1..49:\n  size 200 120\n";
    const used = read(`use systems chemistry circuits biology\n${busy}last = dot`);
    expect(used.problems).toEqual([]);
    expect(used.items.map((it) => it.name)).toEqual(["last"]);
    expect(read(`use systems chemistry circuits biology\n${busy}size 1 1\nlast = dot`).items).toEqual([]);
  });

  it("stays bounded: every library used on every line reads in milliseconds", () => {
    const text = Array.from({ length: LIMITS.lines }, () => "use systems chemistry circuits biology").join("\n");
    const t0 = performance.now();
    const scene = read(text);
    expect(performance.now() - t0).toBeLessThan(100);
    expect(scene.problems).toEqual([]);
  });

  it("draws a def given points where they are, as a line is, and an empty label as nothing", () => {
    const scene = read("use chemistry\nsingle (10, 10) (60, 10)\nyields \"\"");
    const line = scene.items.find((it) => it.shape.kind === "line" && it.name.startsWith("_1."))!;
    expect(line.shape.kind === "line" && line.shape.pts).toEqual([
      [19, 10],
      [51, 10],
    ]);
    expect(read('text ""').problems).toEqual([]);
    expect(read('text ""').items).toEqual([]);
    expect(read("text").problems.length).toBe(1);
  });
});
