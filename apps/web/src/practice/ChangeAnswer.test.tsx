import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PracticeItem } from "../api.ts";
import { ItemCard } from "./ItemCard.tsx";
import { remadeCards } from "../Assessment.tsx";
import { answerChangeable } from "./itemTypes.ts";
import { keptAnswer } from "./useItemCard.ts";

// Changing an answer in an open check before finishing (CQ2): the answer given is in its box, to change and send again;
// how it did stays hidden. A standing exam still takes one answer each.

type Attempt = PracticeItem["attempts"][number];
const recorded = (response: string): Attempt => ({ kind: "answer", response, correct: false, score: 0, feedback: null, model: null, ts: "2026-12-17T10:00:00.000Z", appeal: null });
const question = (over: Partial<PracticeItem>): PracticeItem => ({ id: "q1", pack: "history", type: "short", prompt: "Why did the Estates-General meet?", hints: [], difficulty: 2, attempts: [], firstScore: null, exam: true, ...over });
const card = (item: PracticeItem) => renderToStaticMarkup(<ItemCard item={item} n={1} onUpdate={() => {}} />);
/** The card's main button: its text, and whether it can be pressed. */
function submitButton(html: string): { label: string; disabled: boolean } {
  const m = /<div class="actions"><button type="button" class="btn"( disabled="")?>([^<]*)<\/button>/.exec(html);
  return { label: m?.[2] ?? "", disabled: !!m?.[1] };
}

describe("changing a check's answer before finishing (CQ2)", () => {
  it("a check's answer can be changed; a standing exam's can't; practice isn't an exam", () => {
    expect(answerChangeable(question({}))).toBe(true);
    expect(answerChangeable(question({ standingExam: true }))).toBe(false);
    expect(answerChangeable(question({ exam: false }))).toBe(false);
  });

  it("shows the answer given in its box, with Change answer (not pressable until it is changed) and nothing of how it did", () => {
    const html = card(question({ attempts: [recorded("The crown's debt")] }));
    expect(html).toContain("The crown&#x27;s debt");
    expect(submitButton(html)).toEqual({ label: "Change answer", disabled: true });
    expect(html).toContain("You can change it until you finish");
    expect(html).not.toMatch(/is-correct|is-wrong|%<\/strong>/);
  });

  it("a worked answer changed is graded again by a model: its cost and how it is graded stay beside the button", () => {
    const html = card(question({ pack: "math", type: "numeric", prompt: "Find the limit.", attempts: [recorded("x -> 2, so 4")] }));
    expect(submitButton(html)).toEqual({ label: "Change answer", disabled: true });
    expect(html).toContain("Graded on your steps and on reaching the right answer."); // shown with the cost (ActionCost)
  });

  it("a multiple-choice answer given is picked again", () => {
    const choice = card(question({ type: "choice", options: ["1789", "1799", "1815"], attempts: [recorded("1")] }));
    expect(choice).toMatch(/class="option selected[^"]*"><input type="radio" name="choice-q1" checked=""[^>]*\/><span class="dot" aria-hidden="true"><\/span><span class="option-label">.*1799/);
    expect(submitButton(choice)).toEqual({ label: "Change answer", disabled: true });
  });

  it("a standing exam keeps its one answer", () => {
    const html = card(question({ standingExam: true, attempts: [recorded("The crown's debt")] }));
    expect(submitButton(html)).toEqual({ label: "Answer recorded", disabled: true });
    expect(html).toContain("You&#x27;ll see how you did when you finish.");
    expect(html).not.toContain("You can change it");
  });

  it("an exam's card keeps its live region there before it is answered, so the first note is announced", () => {
    expect(card(question({}))).toContain('<p class="hint" aria-live="polite"></p>');
  });

  it("a card is made afresh only for an answer given elsewhere, not for its own (focus stays)", () => {
    const before = [question({ id: "q1", attempts: [recorded("a")] }), question({ id: "q2" })];
    const later = (ts: string, response: string): Attempt => ({ ...recorded(response), ts });
    // Read again after the phone answered q2: only q2's card is made afresh.
    const afterPhone = [before[0]!, question({ id: "q2", attempts: [later("2026-12-17T10:05:00.000Z", "b")] })];
    expect(remadeCards({}, before, afterPhone)).toEqual({ q2: 1 });
    // Nothing changed elsewhere: nothing is made afresh.
    expect(remadeCards({ q2: 1 }, afterPhone, afterPhone)).toEqual({ q2: 1 });
  });

  it("a changed answer that isn't taken puts the kept one back in the box, and says so", () => {
    const why = "A newer answer to this question was sent while this one was being graded, so the newer one is kept.";
    const order = keptAnswer(question({ type: "chronology", events: ["a", "b", "c"], attempts: [recorded("2,0,1")] }), why);
    expect(order).toMatchObject({ order: [2, 0, 1], message: `${why} The answer kept is the one now in the box.` });
    expect(keptAnswer(question({ attempts: [recorded("The debt")] }), why).response).toBe("The debt");
    expect(keptAnswer(question({ type: "equation", attempts: [recorded("2, 1, 2")] }), why).coefs).toEqual(["2", "1", "2"]);
    expect(keptAnswer(question({ type: "identify", attempts: [recorded('{"artist":"Goya","year":"1814"}')] }), why)).toMatchObject({ artist: "Goya", year: "1814" });
    expect(keptAnswer(question({}), why).message).toMatch(/No answer is kept/);
  });
});
