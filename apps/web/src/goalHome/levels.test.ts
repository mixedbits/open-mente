import { describe, expect, it } from "vitest";
import type { ConceptView } from "../api.ts";
import { upNext } from "../conceptRow.ts";
import { conceptLabel } from "./conceptText.ts";
import { goalProgress } from "./facts.ts";

const concept = (id: string, status: ConceptView["status"], more: Partial<ConceptView> = {}): ConceptView => ({
  id,
  title: id,
  masteryCriteria: "x",
  prereqs: [],
  status,
  mastery: { estimate: null, confidence: 0, evidenceCount: 0 },
  lessons: 0,
  ...more,
});

describe("Proficient and Mastered on a goal's page (D126)", () => {
  it("tags a row with its level, Proficient calmer than Mastered", () => {
    const byId = new Map<string, ConceptView>();
    expect(conceptLabel(concept("a", "proficient"), undefined, byId, "strict")).toMatchObject({ label: "Proficient", badge: "proficient" });
    expect(conceptLabel(concept("a", "mastered"), undefined, byId, "strict")).toMatchObject({ label: "Mastered", badge: "ok" });
    // Placed out by the starting-point check is proficient.
    expect(conceptLabel(concept("a", "proficient", { placed: true }), undefined, byId, "strict")).toMatchObject({ label: "Proficient" });
  });

  it("counts proficient and mastered concepts toward the goal's progress, and moves up next past a proficient one", () => {
    const concepts = [concept("a", "proficient"), concept("b", "mastered"), concept("c", "ready", { prereqs: ["a"] }), concept("d", "locked")];
    const p = goalProgress(concepts);
    expect(p).toMatchObject({ proficient: 1, mastered: 1, pct: 50 });
    expect(p.next?.id).toBe("c");
    expect(upNext(concepts)?.id).toBe("c");
  });
});
