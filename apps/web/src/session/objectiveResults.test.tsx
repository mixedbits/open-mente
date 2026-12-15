import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ObjectiveResults, objectiveResults, objectivesHeadline } from "./objectiveResults.tsx";

const objectives = ["You will be able to compute $f'(x)$.", "You will be able to explain why.", "You will be able to spot the mistake."];
const questions = [{ objective: "O1" }, { objective: "O1" }, { objective: "O2" }, { objective: "O2", extra: true }, {}];

describe("results by objective (GI3)", () => {
  it("says which objectives the check showed, by the questions that name each; extra questions don't count", () => {
    const results = objectiveResults(objectives, questions, [
      { index: 0, score: 1 },
      { index: 1, score: 0.7 },
      { index: 2, score: 0.5 },
      { index: 3, score: 1 },
    ]);
    // An objective no question serves is left out.
    expect(results).toEqual([
      { text: objectives[0], state: "shown", answered: 2, total: 2 },
      { text: objectives[1], state: "not_yet", answered: 1, total: 1 },
    ]);
    expect(objectivesHeadline(results)).toBe("You showed 1 of 2 objectives");
    expect(objectiveResults(objectives, questions, [])[0]!.state).toBe("unanswered");
  });

  it("says nothing for a lesson written before checks named objectives, or before anything is answered", () => {
    expect(objectiveResults(objectives, [{}, {}], [{ index: 0, score: 1 }])).toEqual([]);
    expect(objectiveResults(undefined, questions, [{ index: 0, score: 1 }])).toEqual([]);
    expect(renderToStaticMarkup(<ObjectiveResults results={objectiveResults(objectives, questions, [])} />)).toBe("");
  });

  it("shows each objective with its result", () => {
    const html = renderToStaticMarkup(<ObjectiveResults results={objectiveResults(objectives, questions, [{ index: 0, score: 1 }, { index: 2, score: 0.4 }])} />);
    expect(html).toContain("You showed 1 of 2 objectives");
    expect(html).toContain(">Shown<");
    expect(html).toContain(">Not yet<");
    expect(html).toContain("katex");
    expect(html).toContain("(1 of 2 questions answered)");
  });
});
