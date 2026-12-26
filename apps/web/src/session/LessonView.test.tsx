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

describe("a figure from the learner's document", () => {
  it("draws a formula in its caption instead of showing its TeX", () => {
    const lesson = { intro: "An intro.", sections: [{ heading: "H", body: "A body.", figures: [{ id: "f1", caption: "The plot of $y = x^2$", page: 4 }] }], workedExamples: [], keyIdeas: [], commonMistakes: [] } as unknown as Lesson;
    const html = renderToStaticMarkup(<LessonView lesson={lesson} />);
    const caption = html.match(/<span class="figure-text">(.*?)<\/span><span class="hint figure-source">/s)?.[1] ?? "";
    expect(caption).toContain("katex");
    expect(caption).not.toContain("$y");
    expect(caption).toContain("The plot of ");
  });

  it("names the course reading a figure is from (SC2b), and the goal's document otherwise", () => {
    const lesson = { intro: "An intro.", sections: [{ heading: "H", body: "A body.", figures: [{ id: "f1", caption: "", page: 4 }, { id: "f2", caption: "", page: 2, from: "Propositions: book.pdf" }] }], workedExamples: [], keyIdeas: [], commonMistakes: [] } as unknown as Lesson;
    const html = renderToStaticMarkup(<LessonView lesson={lesson} />);
    expect(html).toContain("From your course document, page 4");
    expect(html).toContain("From “Propositions: book.pdf”, page 2");
  });
});

describe("the lesson's resources (RL1a)", () => {
  const source = (id: number, title: string, copy: boolean) => ({ id, kind: "text" as const, title, url: null, locator: null, note: null, copy });

  it("offers Read on a resource with a saved copy, and only where the lesson can open it", () => {
    const sources = [source(1, "Notes on induction", true), source(2, "A book I own", false)];
    const html = renderToStaticMarkup(<LessonView lesson={lessonWithHeading("H")} sources={sources} reading={sources[0]!} onRead={() => {}} />);
    expect(html.match(/>Read<\/button>/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<LessonView lesson={lessonWithHeading("H")} sources={sources} reading={sources[0]!} />)).not.toContain(">Read</button>");
  });
});

it("colors a worked example's code, which is Python, and leaves its text as written", () => {
  const lesson = { intro: "", sections: [], workedExamples: [{ problem: "P", steps: "S", code: "def find(self, k):\n    return k in self.table" }], keyIdeas: [], commonMistakes: [] } as unknown as Lesson;
  const code = renderToStaticMarkup(<LessonView lesson={lesson} />).match(/<pre class="code-example">(.*?)<\/pre>/s)?.[1] ?? "";
  expect(code).toContain('<span class="hljs-keyword">def</span>');
  expect(code.replace(/<[^>]+>/g, "")).toBe("def find(self, k):\n    return k in self.table");
});
