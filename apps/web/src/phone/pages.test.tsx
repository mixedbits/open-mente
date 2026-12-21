import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { lessonPage } from "./lesson.tsx";
import type { PhoneState } from "./usePhone.ts";

const phone = (over: Partial<PhoneState>) => ({ pagesSent: null, homework: false, sendPage: async () => true, busy: null, error: null, waiting: false, canNote: false, canAskTutor: false, ...over }) as unknown as PhoneState;

describe("homework from the phone (HW1c)", () => {
  it("photographs an assignment's pages in order, and shows nothing else on that link", () => {
    const first = renderToStaticMarkup(lessonPage({ title: "Discrete math", questions: [] }, phone({ pagesSent: 0 })));
    expect(first).toContain("Take a photo of page 1");
    expect(first).toContain('capture="environment"');
    expect(first).not.toContain("Submit grades");
    expect(renderToStaticMarkup(lessonPage({ title: "Discrete math", questions: [] }, phone({ pagesSent: 2 })))).toContain("2 pages sent to your computer");
  });

  it("says that nothing is graded on an assignment's questions", () => {
    const html = renderToStaticMarkup(lessonPage({ title: "PS1", questions: [] }, phone({ homework: true })));
    expect(html).toContain("Nothing is graded.");
    expect(html).not.toContain("Submit grades");
  });
});
