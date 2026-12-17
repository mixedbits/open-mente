import { describe, expect, it, vi } from "vitest";
import type { Verifier } from "../../verify/verifier.ts";
import type { MathItem } from "./items.ts";
import { mathPack } from "./pack.ts";

const fence = (lines: string[]) => "```geometry\n" + lines.join("\n") + "\n```";
const RECTANGLE = ["A = (0, 0)", "B = (8, 0)", "C = (8, 4)", "D = (0, 4)", "polygon A B C D", "side A B: 8 cm"];

describe("a math problem's figure (GM3)", () => {
  const item = (prompt: string): MathItem => ({ type: "numeric", prompt, solution: "8 × 4 = 32", hints: [], difficulty: 1, answer: "32", check: "8*4", tolerance: null });
  const verifier = () => ({ call: vi.fn(async () => ({ ok: true, reason: null })) }) as unknown as Verifier & { call: ReturnType<typeof vi.fn> };

  it("that disagrees with what it states fails the problem, before its answer is proved", async () => {
    const v = verifier();
    const r = await mathPack.verify(item(`Find the area of the rectangle.\n${fence([...RECTANGLE, "side B C: 2 cm"])}`), { verifier: v } as never);
    expect(r).toEqual({ reason: expect.stringContaining("its figure isn't drawn as it is labelled: side AB is labelled 8 cm") });
    expect(v.call).not.toHaveBeenCalled();
  });

  it("that agrees lets the problem be proved as usual, as does a problem with no figure", async () => {
    for (const prompt of [`Find the area of the rectangle.\n${fence([...RECTANGLE, "side B C: 4 cm"])}`, "Find the area of an 8 cm by 4 cm rectangle."]) {
      const v = verifier();
      const r = await mathPack.verify(item(prompt), { verifier: v } as never);
      expect(r).toHaveProperty("item");
      expect(v.call).toHaveBeenCalledOnce();
    }
  });
});
