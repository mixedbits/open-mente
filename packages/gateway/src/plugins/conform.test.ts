import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";

// The kit for authors (`scripts/conform.ts`) against a sound plugin, and the same with one thing wrong at a time.

const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const kit = fileURLToPath(new URL("../../scripts/conform.ts", import.meta.url));
const manifest = {
  contract: 3, id: "sums", title: "Sums", subjects: ["sums"], checks: true,
  kinds: [{ name: "sum", help: "Rows: a and b.", tasks: ["add"], asks: true }],
  start: { label: "Add", block: "kind: sums.sum\na: 2\nb: 3" },
  exercises: { kind: "sum", task: "add", topics: ["adding"] },
};
const WORKER = `import { readFileSync } from "node:fs";
const r = JSON.parse(readFileSync(0, "utf8"));
const read = (text) => { const [, a, b] = /a: (\\d+)\\nb: (\\d+)/.exec(text) ?? []; return a ? { a: +a, b: +b } : null; };
const does = {
  read: () => read(r.text),
  still: () => Number.isInteger(r.description.a) ? { svg: "<svg xmlns='http://www.w3.org/2000/svg'></svg>", words: "A sum of " + r.description.a + " and " + r.description.b } : null,
  exercises: () => [{ ask: "Add.", block: "kind: sums.sum\\na: 40000\\nb: 2345", key: { sum: 42345 }, answer: "42345", solution: "Add the ones first.", hints: [], difficulty: r.difficulty }],
  grade: () => Number.isInteger(r.description?.sum) ? { score: Number(r.answer === String(r.description.sum)), feedback: "." } : null,
  check: () => ({ ok: true }),
  ask: () => typeof r.data?.a === "number" ? { sum: r.data.a + r.data.b } : null,
};
process.stdout.write(JSON.stringify({ id: r.id, result: does[r.method]() }) + "\\n");`;
const FRAME = `openmente.onShow((root, shown) => {
  const [, a, b] = /a: (\\d+)\\nb: (\\d+)/.exec(shown.block);
  const tries = Number.isInteger(shown.kept?.tries) ? shown.kept.tries : 0;
  root.innerHTML = "<p>" + a + " + " + b + "</p><button>Add</button><p id=n>" + tries + "</p>";
  root.querySelector("button").onclick = async () => { if (!shown.graded) await openmente.ask({ a: +a, b: +b }); openmente.keep({ tries: tries + 1 }, "Tried."); };
});`;

function tried(change: (worker: string, frame: string) => [string, string]): Promise<{ code: number; said: string }> {
  const dist = mkdtempSync(join(tmpdir(), "om-conform-"));
  const [worker, frame] = change(WORKER, FRAME);
  writeFileSync(join(dist, "plugin.json"), JSON.stringify({ manifest, version: "0.0.1", worker: "sums.mjs", frame: "figure.js" }));
  writeFileSync(join(dist, "sums.mjs"), worker);
  writeFileSync(join(dist, "figure.js"), frame);
  return new Promise((done) => execFile(process.execPath, [kit, dist], (error, stdout, stderr) => {
    rmSync(dist, { recursive: true, force: true });
    done({ code: error ? Number(error.code) : 0, said: stdout + stderr });
  }));
}
const inWorker = (from: string, to: string) => (worker: string, frame: string): [string, string] => [worker.replace(from, to), frame];
const inFrame = (from: string, to: string) => (worker: string, frame: string): [string, string] => [worker, frame.replace(from, to)];

describe.runIf(existsSync(CHROME)).concurrent("the kit for plugin authors", () => {
  it("finds nothing wrong with a sound plugin", async ({ expect }) => {
    expect(await tried((worker, frame) => [worker, frame])).toEqual({ code: 0, said: expect.stringMatching(/^Sums: (\d+) of \1 hold\.\n$/) });
  }, 60_000);

  for (const [name, change, problem] of [
    ["a picture that changes", inWorker('"A sum of "', '"Drawn at " + performance.now() + " "'), "another picture the second time"],
    ["a crash on what can't be read", inWorker("read: () => read(r.text)", "read: () => ({ a: read(r.text).a, b: 1 })"), "read fails on"],
    ["an answer in the picture", inWorker('"A sum of "', '"It is " + (r.description.a + r.description.b) + " "'), "say its answer"],
    ["a right answer graded wrong", inWorker("String(r.description.sum)", "r.description.sum"), "the right answer to"],
    ["everything graded right", inWorker("Number(r.answer === String(r.description.sum))", "1"), "nonsense is a right answer"],
    ["a save that breaks it", inFrame("Number.isInteger(shown.kept?.tries) ? shown.kept.tries : 0", "shown.kept ? shown.kept.tries.valueOf() : 0"), "as what was kept"],
    ["an answer in a graded figure", inFrame('"</p><button>', '"</p><i hidden>" + (+a + +b) + "</i><button>'), "holds its answer"],
    ["a button with no name", inFrame("<button>Add</button>", "<button></button>"), "no name for a screen reader"],
    ["a figure too wide", inFrame("<button>Add", "<button style='width:400px'>Add"), "wider than a frame of 300"],
    ["a control the keyboard can't reach", inFrame("<button>Add", "<button tabindex=-1>Add"), "the keyboard reaches nothing"],
    ["a figure that never draws", inFrame("openmente.onShow(", "void ("), 'says "nothing for four seconds"'],
    ["no reply to a check", inWorker("check: () => ({ ok: true }),", ""), "check fails on"],
    ["a crash on an answer", inWorker("Number(r.answer ===", "Number(r.answer.trim() ==="), "grade fails on the answer"],
    ["a picture the app can't show", inWorker(" xmlns='http://www.w3.org/2000/svg'", ""), "no picture the app can show"],
    ["a grade with no words", inWorker(', feedback: "."', ""), "the right answer to"],
    ["an exercise the app leaves out", inWorker('ask: "Add.", ', ""), "the app leaves out an exercise"],
    ["a figure that asks the internet", inFrame("root.innerHTML =", 'fetch("https://example.com/").catch(() => {}); root.innerHTML ='), "the app's seal stops it"],
    ["an ask that takes too long", inWorker("ask: () => typeof", "ask: () => r.data?.a === 2 && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 9000) && typeof"), "Plugin timed out"],
    ["a save of nothing", inFrame("{ tries: tries + 1 }", "undefined"), "nothing, or too much, to keep"],
  ] as const) it(`finds ${name}`, async ({ expect }) => {
    expect(change(WORKER, FRAME)).not.toEqual([WORKER, FRAME]);
    const { code, said } = await tried(change);
    expect(said).toContain(problem);
    expect(code).toBe(1);
  }, 60_000);
});
