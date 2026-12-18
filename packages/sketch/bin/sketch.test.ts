import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { A_REQUEST } from "../src/gallery.ts";
import { SKETCH_HELP } from "../src/index.ts";
import { run } from "./sketch.ts";

const BIN = fileURLToPath(new URL("./sketch.ts", import.meta.url));

/** The command run for real, with `input` on stdin. */
function sketch(args: string[], input = "") {
  return spawnSync(process.execPath, [BIN, ...args], { input, encoding: "utf8" });
}

describe("sketch help", () => {
  it("prints the whole language", () => {
    expect(run(["help"])).toEqual({ stdout: `${SKETCH_HELP}\n`, stderr: "", code: 0 });
  });
});

describe("sketch draw", () => {
  it("prints the still SVG, with no notes", () => {
    const out = run(["draw", "request.sketch"], () => A_REQUEST);
    expect(out.code).toBe(0);
    expect(out.stdout).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(out.stdout).toContain(">Orders API</text>");
    expect(out.stderr).toBe("");
  });

  it("draws what it can and lists the rest as notes, by line", () => {
    const out = run(["draw"], () => 'a = rect "A"\nnonsense here');
    expect(out.code).toBe(0);
    expect(out.stdout).toContain(">A</text>");
    expect(out.stderr).toBe(`line 2: "nonsense" isn't a shape, a motion or a def\n`);
  });

  it("draws a sketch of solids only", () => {
    const out = run(["draw"], () => "view 3d\nbox 10");
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("<polygon");
  });

  it("fails only when nothing could be drawn", () => {
    expect(run(["draw"], () => "nonsense here")).toMatchObject({ stdout: "", code: 1 });
  });

  it("refuses more than one file instead of drawing only the first", () => {
    expect(run(["draw", "a.sketch", "b.sketch"], () => A_REQUEST)).toMatchObject({ stdout: "", code: 2 });
    expect(run(["draw"], () => "")).toEqual({ stdout: "", stderr: "Nothing could be drawn.\n", code: 1 });
  });

  it("keeps hostile text as text: nothing in it is run or becomes markup", () => {
    const out = run(["draw"], () => 'a = rect "<script>alert(1)</script>"\nb = text "<img src=x onerror=alert(1)>"');
    expect(out.code).toBe(0);
    expect(out.stdout).not.toMatch(/<script|<img/);
    expect(out.stdout).toContain("&#60;script&#62;");
  });

  it("says when the file can't be read", () => {
    const out = run(["draw", "missing.sketch"], () => {
      throw new Error("no such file");
    });
    expect(out).toEqual({ stdout: "", stderr: "Can't read missing.sketch: no such file\n", code: 1 });
  });
});

describe("the command run for real", () => {
  it("draws from stdin and from a file, and prints the help", () => {
    const fromStdin = sketch(["draw", "-"], A_REQUEST);
    expect(fromStdin.status).toBe(0);
    expect(fromStdin.stdout).toContain("<title>A request</title>");
    const fromFile = sketch(["draw", fileURLToPath(new URL("../gallery/a-request.sketch", import.meta.url))]);
    expect(fromFile.stdout).toBe(fromStdin.stdout);
    expect(sketch(["help"]).stdout).toBe(`${SKETCH_HELP}\n`);
  });

  it("exits non-zero when nothing could be drawn, and on an unknown command", () => {
    const nothing = sketch(["draw"], "nonsense here");
    expect(nothing.status).toBe(1);
    expect(nothing.stderr).toContain("line 1:");
    const unknown = sketch(["paint"]);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toMatch(/^Usage:/);
  });
});
