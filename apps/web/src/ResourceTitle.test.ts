import { describe, expect, it } from "vitest";
import { plainSearch, searchUrl } from "./ResourceTitle.tsx";

// "find it" searches for a title a model may have written: only as words, never a jump to a site (PI7).

describe("the search a resource's title makes", () => {
  it("keeps the title's words", () => {
    expect(plainSearch("Linear Algebra Done Right")).toBe("Linear Algebra Done Right");
    expect(searchUrl("Calculus, 3rd ed.")).toBe("https://duckduckgo.com/?q=Calculus%2C%203rd%20ed.");
  });

  it("leaves out a leading backslash (straight to the first result) and every !bang word (to another site)", () => {
    expect(plainSearch("\\evil.example my private words")).toBe("evil.example my private words");
    expect(plainSearch(" \\\\ \\x")).toBe("x");
    expect(plainSearch("Calculus !g evil.example")).toBe("Calculus evil.example");
    expect(plainSearch("!w Calculus ! !")).toBe("Calculus");
    expect(plainSearch("Calculus g! evil.example")).toBe("Calculus evil.example");
    expect(searchUrl("!redirect \\x")).toBe("https://duckduckgo.com/?q=x");
  });
});
