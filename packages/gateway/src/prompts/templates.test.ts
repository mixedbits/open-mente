import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { lessonSystem } from "../session/lesson-prompt.ts";
import { LESSON_CASES } from "./lesson-cases.ts";

const FIGURES = [{ id: "f", code: "F1", caption: "A figure", page: 3 }];

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The lesson writer's instructions as the app made them before they were a template (PX5), by their hash. */
const LESSON_BEFORE: Record<string, string> = {
  "adding, grade 1": "24b502187a2dead9fc4b0769ee5ad293f81e09a6024e846ba68ffa18173e04c6",
  "eigenvalues, adult": "b7ca2dcfde6c33b9f506955c287e62a5680ac26fe006a8e3ce543be281c04a1b",
  "limits, college": "f080c117e088337fa0ee0be6cd3fccb602711d0ea122723cea0be1d82dba4a1d",
  "triangle area, grade 7": "e078dcfd21c44063d3fb2116b047dda32819c1b1f9dbd3dd9b3f5608aeb0b2d2",
  "triangle area with figures": "beeb4047010ddb53e7a986e64237ec1537e7282260a142e4dd0729c1ac1e7300",
  "shapes, kindergarten": "b2f298adb6075ea662b13c620457c7846c5046a9a6ac70f8b5526b1074961ae0",
  "newton, grade 10": "0bc3936f0f93f78ce53618467a4fbee22b342b23ffcbc3bb9c1b85b2b3cafd43",
  "cells, adult": "ba09231408b3622b6cf828301a8b4a662a3e31819d4e9deeaca84d67f524e1bd",
  "loops": "0f7b4b2549acdf6c37361c897cfac3dd45356de1f8a8db912b3663d221202a84",
  "estates-general": "87a51e92869e360e217f0adf02c1affd46e6c4d2a5aba1171c169a14ebc20286",
  "gothic cathedrals": "568b7c25ca6c13926a26599b7216d2992d11c681feee4229d9b30b3b8e6d033b",
  "vermeer": "117b2338d9f603a63137b0087be3e0ffbf247b9e0fe8a7f34dc0d537d6933816",
  "essays, grade 5": "87a51e92869e360e217f0adf02c1affd46e6c4d2a5aba1171c169a14ebc20286",
  "poetry, grade 3": "87a51e92869e360e217f0adf02c1affd46e6c4d2a5aba1171c169a14ebc20286",
  "statistics, general": "f931e0d5c0386a623fd87783d35f2fd4d15a26295f6a492a0a80cfc885eced63",
  "spanish, general": "bef7ae2f37086cfecab1814ed389b3b9a0f5fe213d606622cf2c8a239f6d5218",
  "public speaking": "87a51e92869e360e217f0adf02c1affd46e6c4d2a5aba1171c169a14ebc20286",
};

describe("the lesson writer's instructions stay as they were (PX5)", () => {
  it.each(LESSON_CASES.map((c) => [c.name, c] as const))("%s", (name, c) => {
    const system = lessonSystem(c.goal, c.concept, c.figures ? { figures: FIGURES } : {});
    expect(hashOf(system)).toBe(LESSON_BEFORE[name]);
  });
});
