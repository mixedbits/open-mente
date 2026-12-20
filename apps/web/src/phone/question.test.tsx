import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ASKED, questionCard } from "./question.tsx";
import type { Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";

const examQuestion = (more: Partial<Question>): Question => ({ key: "item:1", group: "Questions", prompt: "Which year?", typed: true, answer: "text", gradable: true, exam: true, answered: false, result: null, ...more });
const card = (q: Question) => renderToStaticMarkup(questionCard(q, {} as PhoneState));

describe("a checkpoint's question on the phone (PH11)", () => {
  it("once answered, says so and shows nothing of how it went", () => {
    for (const q of [examQuestion({ answered: true, gradable: false }), examQuestion({ result: { score: 0, correct: null, feedback: null, recorded: true } })]) {
      const html = card(q);
      expect(html).toContain("Answered. You can change it on your computer until you finish, and see how it went then.");
      expect(html).not.toContain("phone-result");
      expect(html).not.toContain("0%");
      expect(html).not.toContain("answer again");
    }
  });
});

describe("a question's geometry figure on the phone (GM2)", () => {
  const block = "A = (0, 0)\nB = (4, 0)\nC = (0, 3)\npolygon A B C\nside A B: 4 cm";
  const prompt = `Find the area.\n\n\`\`\`geometry\n${block}\n\`\`\``;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><text>4 cm</text></svg>';

  it("is shown as the picture the computer drew, with its words for a screen reader", () => {
    const html = card(examQuestion({ prompt, answered: true, figures: [{ block, svg, width: 120, height: 80, alt: "A triangle ABC; AB = 4 cm.", id: "0123456789abcdef" }] }));
    expect(html).toContain('class="drawing geometry"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,');
    expect(html).toContain('alt="A triangle ABC; AB = 4 cm."');
    expect(html).not.toContain("polygon A B C");
  });

  it("is shown as written when the computer couldn't draw it", () => {
    const html = card(examQuestion({ prompt, answered: true }));
    expect(html).toContain("polygon A B C");
    expect(html).not.toContain("<img");
  });
});

describe("the question asked from the computer (PH12)", () => {
  const asked = (key: string | null) => ({ asked: key }) as unknown as PhoneState;

  it("is marked, and every card can be scrolled to by its key", () => {
    const q = examQuestion({ exam: false, key: "check:1", typed: false });
    const html = renderToStaticMarkup(questionCard(q, asked("check:1")));
    expect(html).toContain('id="q-check:1"');
    expect(html).toContain("phone-question asked");
    expect(html).toContain(ASKED);
    const other = renderToStaticMarkup(questionCard(q, asked("check:0")));
    expect(other).toContain('id="q-check:1"');
    expect(other).not.toContain(ASKED);
  });

  it("keeps a checkpoint's rules: asked once answered, it is still answered once, with nothing of how it went", () => {
    const html = renderToStaticMarkup(questionCard(examQuestion({ answered: true, gradable: false }), asked("item:1")));
    expect(html).toContain(ASKED);
    expect(html).toContain("Answered. You can change it on your computer until you finish");
    expect(html).not.toContain("phone-result");
  });
});
