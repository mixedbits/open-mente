import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ConceptHistory } from "../api.ts";
import { changeLabel, changesText, ConceptHistoryChart, pointTitle } from "./ConceptHistory.tsx";
import { shortDay } from "./scoreWorking.ts";

const DAYS = ["2026-12-10T12:00:00.000Z", "2026-12-12T12:00:00.000Z", "2026-12-15T12:00:00.000Z"];
const history: ConceptHistory = {
  points: [
    { ts: DAYS[0]!, estimate: 0.6, level: null, scores: [0.6] },
    { ts: DAYS[1]!, estimate: 0.85, level: "proficient", scores: [1, 0.9] },
    { ts: DAYS[2]!, estimate: 0.9, level: "mastered", scores: [1] },
  ],
  changes: [
    { ts: DAYS[1]!, from: null, to: "proficient" },
    { ts: DAYS[2]!, from: "proficient", to: "mastered" },
  ],
};

describe("a concept's history (GI5)", () => {
  it("names each change of level", () => {
    expect(changeLabel({ from: null, to: "proficient" })).toBe("Proficient");
    expect(changeLabel({ from: "proficient", to: "mastered" })).toBe("Mastered");
    expect(changeLabel({ from: "mastered", to: "proficient" })).toBe("Dropped to proficient");
    expect(changeLabel({ from: "proficient", to: null })).toBe("Dropped a level");
    expect(changesText(history.changes)).toBe(`Proficient on ${shortDay(DAYS[1]!)} · Mastered on ${shortDay(DAYS[2]!)}`);
    expect(changesText([])).toBeNull();
    expect(pointTitle(history.points[1]!)).toBe(`${shortDay(DAYS[1]!)} · answered 100%, 90% · score 85% · Proficient`);
  });

  it("draws the score as a line, the answers as dots, the 80% mark and the changes of level", () => {
    const html = renderToStaticMarkup(<ConceptHistoryChart history={history} />);
    expect(html).toContain('class="score"');
    expect(html.match(/class="answer"/g)!.length).toBe(4);
    expect(html).toContain(">80%<");
    expect(html.match(/class="level-change"/g)!.length).toBe(2);
    expect(html).toContain(">Mastered<");
    expect(html).toContain("<title>");
    // One moment is no history yet.
    expect(renderToStaticMarkup(<ConceptHistoryChart history={{ points: history.points.slice(0, 1), changes: [] }} />)).toBe("");
  });
});
