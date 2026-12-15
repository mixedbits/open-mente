import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { questionCard } from "./question.tsx";
import type { Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";

const examQuestion = (more: Partial<Question>): Question => ({ key: "item:1", group: "Questions", prompt: "Which year?", typed: true, answer: "text", gradable: true, exam: true, answered: false, result: null, ...more });
const card = (q: Question) => renderToStaticMarkup(questionCard(q, {} as PhoneState));

describe("a checkpoint's question on the phone (PH11)", () => {
  it("once answered, says so and shows nothing of how it went", () => {
    for (const q of [examQuestion({ answered: true, gradable: false }), examQuestion({ result: { score: 0, correct: null, feedback: null, recorded: true } })]) {
      const html = card(q);
      expect(html).toContain("Answered. You’ll see how it went when you finish on your computer.");
      expect(html).not.toContain("phone-result");
      expect(html).not.toContain("0%");
      expect(html).not.toContain("answer again");
    }
  });
});
