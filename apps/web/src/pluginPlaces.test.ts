import { describe, expect, it } from "vitest";
import { OUTPUT_PLACES, PLAIN_PLACES } from "./pluginPlaces.ts";

const sources = import.meta.glob("./**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const files = Object.entries(sources).filter(([name]) => !name.endsWith(".test.tsx") && !name.startsWith("./testing/") && !["./MathText.tsx", "./GradedQuestion.tsx"].includes(name)).map(([name, text]) => [name.slice(2), text] as const);

describe("the places a plugin's part may be shown", () => {
  it("are every file that draws text through MathText", () => {
    const shows = files.filter(([, text]) => /from "[./]+(?:MathText|GradedQuestion)\.tsx"/.test(text)).map(([name]) => name);
    expect(Object.keys(OUTPUT_PLACES).sort()).toEqual(shows.sort());
  });

  it("have room for a figure only where text is shown in blocks", () => {
    for (const [name, text] of files) {
      if (OUTPUT_PLACES[name] === "block") expect(text, name).toMatch(/<(?:MathText|GradedQuestion)\b/);
      if (OUTPUT_PLACES[name] === "line") expect(text, name).not.toContain("<MathText");
    }
  });

  it("are told where the text is a question that counts", () => {
    for (const name of ["practice/ItemCard.tsx", "session/CheckQuestion.tsx", "Homework.tsx", "HomeworkTutor.tsx", "Connections.tsx"]) expect(files.find(([file]) => file === name)?.[1], name).toContain("<GradedQuestion");
  });

  it("name the sentences still set as plain text, for as long as they are", () => {
    for (const [name, shown] of Object.entries(PLAIN_PLACES)) {
      const text = files.find(([file]) => file === name)?.[1] ?? "";
      for (const what of shown) expect(text, name).toMatch(new RegExp(`\\{(?:[^{}]*[^\\w.{}])?${what.replaceAll(".", "\\.")}\\}`));
    }
  });
});
