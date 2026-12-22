import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PURPOSES } from "../usage/scope.ts";
import { MODEL_PLACES } from "./places.ts";

describe("the places a plugin may take part", () => {
  it("are every purpose a model is asked for, none closed without a reason", () => {
    expect(Object.keys(MODEL_PLACES).sort()).toEqual([...PURPOSES].sort());
    for (const [purpose, { may, why }] of Object.entries(MODEL_PLACES)) {
      expect(new Set(may).size, purpose).toBe(may.length);
      if (may.length === 0) expect(why, purpose).toBeTruthy();
    }
  });

  it("are as the design says, part by part", () => {
    const design = readFileSync(new URL("../../../../docs/DESIGN.md", import.meta.url), "utf8");
    const table = design.slice(design.indexOf("#### Every model call"), design.indexOf("#### Every place it is shown"));
    const said: Record<string, string[]> = {};
    for (const [, purposes, parts] of table.matchAll(/^\|[^|]*\| ((?:`[a-z_]+`(?:, )?)+) \| ([a-z, ]+) \|$/gm)) {
      for (const [, purpose] of purposes!.matchAll(/`([a-z_]+)`/g)) said[purpose!] = parts === "nothing" ? [] : parts!.split(", ").sort();
    }
    expect(said).toEqual(Object.fromEntries(Object.entries(MODEL_PLACES).map(([purpose, { may }]) => [purpose, [...may].sort()])));
  });
});
