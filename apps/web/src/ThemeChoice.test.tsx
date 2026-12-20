import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ThemeChoice, THEMES } from "./ProfileForm.tsx";

describe("the theme in Settings", () => {
  it("offers Auto, Light and Dark, with the saved one chosen", () => {
    expect(THEMES.map((t) => t.label)).toEqual(["Auto", "Light", "Dark"]);
    const html = renderToStaticMarkup(<ThemeChoice initial="dark" />);
    expect(html).toContain("<h2>Appearance</h2>");
    expect(html).toMatch(/aria-checked="true" class="active"[^>]*>Dark</);
    expect(html).toMatch(/aria-checked="false" class=""[^>]*>Auto</);
  });
});
