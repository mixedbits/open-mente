import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PracticeItem } from "./api.ts";
import { PHONE_WARNING, PhoneAnswers, PhoneWarning } from "./PhoneLink.tsx";
import { ItemCard } from "./practice/ItemCard.tsx";
import { CheckQuestion } from "./session/CheckQuestion.tsx";

// On my phone (PH12): each question can be sent to the phone on its own, on a page that can be answered from one.

const item = (over: Partial<PracticeItem>): PracticeItem => ({ id: "p1", pack: "math", type: "numeric", prompt: "Compute 1+1.", hints: [], difficulty: 1, attempts: [], firstScore: null, ...over });
const onPage = (target: string | null, child: React.ReactNode) => renderToStaticMarkup(<PhoneAnswers target={target}>{() => child}</PhoneAnswers>);
const ASK = "On my phone";

describe("On my phone on each question (PH12)", () => {
  it("warns before a link is made that it should be on a network you trust, and why (T47, D210)", () => {
    const html = renderToStaticMarkup(<PhoneWarning />);
    expect(html).toContain(PHONE_WARNING.title);
    expect(PHONE_WARNING.title).toMatch(/network you trust/);
    expect(html).toContain("plain HTTP");
    expect(PHONE_WARNING.why).toContain("change the script and read the link's key");
    expect(html).toContain("home Wi-Fi");
    expect(html).toContain("public or shared Wi-Fi");
    // The warning is a step of its own: opening the panel is not yet making a link.
    const closed = onPage("/api/sessions/s1", <CheckQuestion sessionId="s1" index={0} question="Why?" initial={undefined} onAsk={() => {}} />);
    expect(closed).not.toContain(PHONE_WARNING.title);
    expect(closed).not.toContain("Make the link");
  });

  it("is on a check-in's question, a practice problem and a checkpoint's question", () => {
    expect(onPage("/api/sessions/s1", <CheckQuestion sessionId="s1" index={0} question="Why?" initial={undefined} onAsk={() => {}} />)).toContain(ASK);
    expect(onPage("/api/concepts/c1/practice", <ItemCard item={item({})} n={1} onUpdate={() => {}} />)).toContain(ASK);
    expect(onPage("/api/assessments/a1", <ItemCard item={item({ exam: true })} n={1} onUpdate={() => {}} />)).toContain(ASK);
  });

  it("isn't where there is no phone link to be had, nor on a question the phone can't answer or that is answered for good", () => {
    expect(onPage(null, <ItemCard item={item({})} n={1} onUpdate={() => {}} />)).not.toContain(ASK);
    // An equation's coefficients are entered on the computer only.
    expect(onPage("/api/concepts/c1/practice", <ItemCard item={item({ pack: "chemistry", type: "equation", reactants: ["H2", "O2"], products: ["H2O"] })} n={1} onUpdate={() => {}} />)).not.toContain(ASK);
    // An exam question is answered once on the phone.
    const answered = { kind: "answer" as const, response: "2", correct: false, score: 0, feedback: null, model: null, ts: "2026-12-19T10:00:00.000Z", appeal: null };
    expect(onPage("/api/assessments/a1", <ItemCard item={item({ exam: true, attempts: [answered] })} n={1} onUpdate={() => {}} />)).not.toContain(ASK);
    // A multiple-choice check question, once answered.
    const picked = { score: 1, feedback: "", answer: "0" } as unknown as Parameters<typeof CheckQuestion>[0]["initial"];
    expect(onPage("/api/sessions/s1", <CheckQuestion sessionId="s1" index={0} question="Which?" options={["a", "b"]} correctIndex={0} initial={picked} onAsk={() => {}} />)).not.toContain(ASK);
  });
});
