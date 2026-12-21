import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TutorCard } from "./tutor.tsx";
import type { PhoneState } from "./usePhone.ts";

const phone = (over: Partial<PhoneState>) => ({ canAskTutor: true, tutorCost: null, tutorGraded: true, tutorAsked: null, askTutor: async () => {}, busy: null, ...over }) as unknown as PhoneState;

describe("a photo of my work, to the lesson's tutor (PT1)", () => {
  it("is offered only where the tutor's model sees pictures", () => {
    expect(renderToStaticMarkup(<TutorCard phone={phone({ canAskTutor: false })} />)).toBe("");
    const html = renderToStaticMarkup(<TutorCard phone={phone({})} />);
    expect(html).toContain("Ask your tutor");
    expect(html).toContain("Take a photo of my work");
    expect(html).toContain('capture="environment"');
    expect(html).toContain("in the lesson on your computer");
    // Beside practice or a worksheet (PT1b): their tutor, with no graded work.
    expect(renderToStaticMarkup(<TutorCard phone={phone({ tutorGraded: false })} />)).toContain("beside this page on your computer");
  });

  it("shows the question asked with its photo, and the reply once it is written", () => {
    const waiting = renderToStaticMarkup(<TutorCard phone={phone({ tutorAsked: { shot: "blob:x", question: "Where did I go wrong?", reply: null } })} />);
    expect(waiting).toContain("Where did I go wrong?");
    expect(waiting).toContain("Your tutor is answering");
    const replied = renderToStaticMarkup(<TutorCard phone={phone({ tutorAsked: { shot: "blob:x", question: "", reply: "Your second line drops a sign." } })} />);
    expect(replied).toContain("Your second line drops a sign.");
    expect(replied).not.toContain("Your tutor is answering");
  });
});
