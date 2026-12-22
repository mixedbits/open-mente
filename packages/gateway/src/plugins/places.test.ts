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

  it("are the ones the design lists", () => {
    const design = readFileSync(new URL("../../../../docs/DESIGN.md", import.meta.url), "utf8");
    const listed = [...design.slice(design.indexOf("#### Every model call"), design.indexOf("#### Every place it is shown")).matchAll(/`([a-z_]+)`/g)].map((match) => match[1]);
    expect([...new Set(listed)].sort()).toEqual([...PURPOSES].sort());
  });
});
