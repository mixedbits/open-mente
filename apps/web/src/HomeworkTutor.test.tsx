import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { askedParts, HomeworkBubble, HomeworkTutor } from "./HomeworkTutor.tsx";

describe("the homework tutor under a question (HW2)", () => {
  it("tells a question from the passage it goes under", () => {
    expect(askedParts("Where do I start?")).toEqual({ question: "Where do I start?", passage: null });
    expect(askedParts("Explain the idea under this.\n\n> A base case.\n> And a step.")).toEqual({ question: "Explain the idea under this.", passage: "A base case.\nAnd a step." });
    expect(askedParts("Is a > b?\n\nor not")).toEqual({ question: "Is a > b?\n\nor not", passage: null });
  });

  it("shows the reading's own words a reply points to, with where they are from", () => {
    const text = 'Your notes say it [1].\n\n```reading-quotes\n{"sourceId":7,"quotes":[{"n":1,"quote":"in or out of the set"}]}\n```';
    const html = renderToStaticMarkup(<HomeworkBubble message={{ id: 1, key: "k", role: "assistant", text, source: "Course notes" }} />);
    expect(html).toContain("[1] “in or out of the set”, Course notes");
    expect(html).not.toContain("reading-quotes");
  });

  it("opens from its question, saying how much was asked", () => {
    const message = { id: 1, key: "k", role: "user" as const, text: "x" };
    const html = renderToStaticMarkup(<HomeworkTutor assignment={1} k="k" label="2" working={() => ""} initial={[message]} turn={null} onKept={() => {}} />);
    expect(html).toContain("Ask the tutor (1)");
  });
});
