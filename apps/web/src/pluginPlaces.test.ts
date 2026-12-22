import { describe, expect, it } from "vitest";
import { OUTPUT_PLACES } from "./pluginPlaces.ts";

const sources = import.meta.glob("./**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const files = Object.entries(sources).filter(([name]) => !name.endsWith(".test.tsx") && !name.startsWith("./testing/") && name !== "./MathText.tsx").map(([name, text]) => [name.slice(2), text] as const);

describe("the places a plugin's part may be shown", () => {
  it("are every file that shows a model's text", () => {
    const shows = files.filter(([, text]) => /from "[./]+MathText\.tsx"/.test(text)).map(([name]) => name);
    expect(Object.keys(OUTPUT_PLACES).sort()).toEqual(shows.sort());
  });

  it("have room for a figure only where text is shown in blocks", () => {
    for (const [name, text] of files) {
      if (OUTPUT_PLACES[name] === "block") expect(text, name).toContain("<MathText");
      if (OUTPUT_PLACES[name] === "line") expect(text, name).not.toContain("<MathText");
    }
  });
});
