import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LessonView } from "./LessonView.tsx";

type Lesson = Parameters<typeof LessonView>[0]["lesson"];

function lessonWithHeading(heading: string): Lesson {
  return { intro: "An intro.", sections: [{ heading, body: "A body." }], workedExamples: [], keyIdeas: [], commonMistakes: [] } as unknown as Lesson;
}

describe("a lesson section's heading", () => {
  it("draws a formula instead of showing its TeX", () => {
    const html = renderToStaticMarkup(<LessonView lesson={lessonWithHeading("The Born rule: $|\\Psi|^2$ is a probability density")} />);
    const heading = html.match(/<h2>(.*?)<\/h2>/s)?.[1] ?? "";
    expect(heading).toContain("katex");
    expect(heading).not.toContain("$|");
    expect(heading).toContain("The Born rule: ");
  });

  it("keeps a plain heading as it is", () => {
    const html = renderToStaticMarkup(<LessonView lesson={lessonWithHeading("Normalization: the particle is somewhere")} />);
    expect(html).toContain("<h2>Normalization: the particle is somewhere</h2>");
  });
});
