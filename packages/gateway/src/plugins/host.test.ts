import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gradePoint, planeWords, readPlane, type PluginManifest } from "@openmente/plugin-sdk";
import { PluginHost, manifestSchema } from "./host.ts";

const manifest: PluginManifest = {
  contract: 1, id: "fixture", title: "Fixture", subjects: ["geometry"],
  kinds: [{ name: "fixture-plane", help: "Moves a point.", tasks: ["plot"] }],
  guidance: "Draw the axes.", facts: true, checks: true,
};
const worker = fileURLToPath(new URL("./test-worker.mjs", import.meta.url));
describe("the plugin boundary", () => {
  it("allows one extended analysis without blocking ordinary calls", async () => {
    const kind = "fixture-plane";
    const host = new PluginHost([{ manifest: { ...manifest, contract: 3, kinds: [{ ...manifest.kinds![0]!, asks: true }] }, worker }]);
    const job = { method: "ask", kind, extended: true, data: "long" } as const;
    const running = host.call("fixture", job);
    await expect(host.call("fixture", job)).rejects.toThrow("already running");
    expect(await host.call("fixture", { method: "ask", kind, data: "short" })).toBe(false);
    expect(await running).toBe(true);
    expect(await host.call("fixture", { ...job, data: "short" })).toBe(true);
  }, 12000);
  it("runs a reviewed worker outside the gateway and passes only the request", async () => {
    const host = new PluginHost([{ manifest, worker }]);
    const result = await host.call("fixture", { method: "facts", place: "lesson", subject: "geometry", text: "" });
    expect(result).toMatchObject({ facts: "A point has two coordinates." });
    expect((result as { environment: string[] }).environment.filter(key => key !== "__CF_USER_TEXT_ENCODING")).toEqual([]);
    expect(result).not.toMatchObject({ process: process.pid });
    const description = await host.call("fixture", { method: "read", kind: "fixture-plane", text: "2,3" });
    expect(description).toMatchObject({ point: { x: 2, y: 3 } });
    expect(await host.call("fixture", { method: "grade", kind: "fixture-plane", description, task: "plot", answer: { x: 2, y: 3 } })).toEqual({ correct: true });
  });

  it("rejects unregistered workers, duplicate capabilities and large replies", async () => {
    const host = new PluginHost([{ manifest, worker }]);
    await expect(host.call("other", { method: "facts", place: "lesson", subject: "geometry", text: "" })).rejects.toThrow("unavailable");
    await expect(host.call("fixture", { method: "check", place: "lesson", text: "oversize" })).rejects.toThrow("too large");
    expect(manifestSchema.safeParse({ ...manifest, kinds: [...manifest.kinds!, ...manifest.kinds!] }).success).toBe(false);
    expect(manifestSchema.safeParse({ ...manifest, id: "../outside" }).success).toBe(false);
    // What the second contract added needs it, and a figure to start is one of the plugin's own.
    const asks = { kinds: [{ name: "fixture-plane", help: "Moves a point.", tasks: [], asks: true }] };
    const start = { label: "Move it", block: "kind: fixture.fixture-plane" };
    const reads = (more: object): boolean => manifestSchema.safeParse({ ...manifest, ...more }).success;
    expect([reads(asks), reads({ start }), reads({ contract: 2, ...asks, start }), reads({ contract: 4 })]).toEqual([false, false, true, false]);
    expect(reads({ kinds: [{ name: "a", help: "A.", tasks: [], beside: "Point." }] })).toBe(false);
    expect(reads({ contract: 2, start: { ...start, block: "kind: other.board" } })).toBe(false);
    expect(reads({ contract: 2, start: { ...start, block: "kind: fixture.other" } })).toBe(false);
    await expect(host.call("fixture", { method: "ask", kind: "fixture-plane", data: 1 })).rejects.toThrow("does not offer");
  });

  it("cancels a worker promptly", async () => {
    const abort = new AbortController();
    const host = new PluginHost([{ manifest, worker }]);
    const task = host.call("fixture", { method: "check", place: "lesson", text: "slow" }, abort.signal);
    await new Promise((resolve) => setTimeout(resolve, 80));
    abort.abort();
    await expect(task).rejects.toThrow();
  });
});

describe("a plugin that is slow or broken", () => {
  const facts = { method: "facts", place: "lesson", subject: "geometry", text: "" } as const;
  const slow = { method: "check", place: "lesson", text: "slow" } as const;

  it("doesn't keep a learner waiting: a stopped call leaves the queue at once, and theirs goes first", async () => {
    const host = new PluginHost([{ manifest, worker }]);
    const order: string[] = [];
    const busy = Array.from({ length: 4 }, () => host.call("fixture", slow).catch(() => order.push("slow")));
    const later = Array.from({ length: 12 }, () => host.call("fixture", facts).then(() => order.push("lesson"), () => order.push("lesson refused")));
    const stop = new AbortController();
    const stopped = host.call("fixture", facts, stop.signal, true).catch((error: Error) => error.message);
    const urgent = host.call("fixture", facts, undefined, true).then(() => order.push("tutor"), () => order.push("tutor refused"));
    const started = performance.now();
    stop.abort();
    expect(await stopped).toContain("canceled");
    expect(performance.now() - started).toBeLessThan(200);
    await Promise.all([...busy, ...later, urgent]);
    // Among the first four to have a worker, though twelve were there before it.
    const answered = order.filter((each) => each !== "slow");
    expect(answered.indexOf("tutor")).toBeGreaterThanOrEqual(0);
    expect(answered.indexOf("tutor")).toBeLessThan(8);
    // Failing again and again, it is left alone for a while; and every worker's place was given back.
    await Promise.all(Array.from({ length: 4 }, () => host.call("fixture", slow).catch(() => undefined)));
    expect(host.resting("fixture")).toBe(true);
    await expect(host.call("fixture", facts)).rejects.toThrow("too often");
    host.install({ manifest, worker });
    expect(await Promise.all(Array.from({ length: 6 }, () => host.call("fixture", facts)))).toHaveLength(6);
  });
});

describe("how long a plugin may take", () => {
  it("is longer for what its figure asks: the learner made a move and waits", async () => {
    const folder = mkdtempSync(join(tmpdir(), "om-slow-"));
    const slow = join(folder, "worker.mjs");
    writeFileSync(slow, 'let text = "";\nfor await (const more of process.stdin) text += more;\nsetTimeout(() => console.log(JSON.stringify({ id: JSON.parse(text).id, result: "moved" })), 2400);\n');
    const host = new PluginHost([{ manifest: { contract: 2, id: "slow", title: "Slow", subjects: ["slow"], facts: true, kinds: [{ name: "board", help: "A board.", tasks: [], asks: true }] }, worker: slow }]);
    const [move, facts] = await Promise.allSettled([host.call("slow", { method: "ask", kind: "board", data: null }), host.call("slow", { method: "facts", place: "tutor", subject: "slow", text: "" })]);
    expect(move).toEqual({ status: "fulfilled", value: "moved" });
    expect(facts.status).toBe("rejected");
    rmSync(folder, { recursive: true });
  }, 10_000);
});

describe("the built-in plane", () => {
  it("reads a bounded diagram and checks points with a tolerance", () => {
    const plane = readPlane("kind: plane\ntitle: A line\npoint: 1, -2\npoint2: 3, 4");
    expect(planeWords(plane!)).toBe("A line. A line segment from (1, -2) to (3, 4).");
    expect(gradePoint({ x: 3, y: 4 }, { x: 3.04, y: 4 })).toBe(true);
    expect(gradePoint({ x: 3, y: 4 }, { x: 3.1, y: 4 })).toBe(false);
    expect(readPlane("kind: plane\npoint: 12, 5")).toBeNull();
    expect(readPlane("kind: plane\npoint: 2, 2\npoint: 3, 3")).toBeNull();
    expect(readPlane("kind: plane\nconstructor: anything\npoint: 2, 2")).toBeNull();
    expect(readPlane("kind: plane\npoint: 2, 2\ntitle: " + "x".repeat(4000))).toBeNull();
  });
});
