import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WidgetView } from "@openmente/plugin-sdk";
import { MathText } from "./MathText.tsx";
import { WidgetFigure } from "./PluginWidget.tsx";

const kept: WidgetView = { state: "on", plugin: "chess", name: "Chess", title: "The Ruy Lopez", svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', words: 'A board with "e4".' };
const html = (more: Partial<WidgetView>) => renderToStaticMarkup(<WidgetFigure view={{ ...kept, ...more }} />);

describe("a plugin's figure on the page", () => {
  it("is its picture, as an image, with the words of it for who can't see it", () => {
    const shown = html({});
    expect(shown).toContain('<img src="data:image/svg+xml;charset=utf-8,');
    expect(shown).toContain("A board with &quot;e4&quot;.");
    expect(shown).not.toContain("<script");
    expect(shown).not.toContain("plugin is");
  });

  it("says which plugin it needs when that isn't drawing it", () => {
    expect(html({ state: "off" })).toContain("Shown as a picture: the Chess plugin is turned off.");
    expect(html({ state: "missing" })).toContain("Shown as a picture: the Chess plugin isn&#x27;t installed.");
    const bare = html({ state: "missing", svg: null, words: "" });
    expect(bare).toContain("The Ruy Lopez");
    expect(bare).toContain("This figure needs the Chess plugin, which isn&#x27;t installed.");
    expect(bare).not.toContain("<img");
  });

  it("stands between the paragraphs round it, and never shows the block's own text", () => {
    const shown = renderToStaticMarkup(<MathText text={"First.\n\n```interactive\nkind: chess.board\ntitle: <b>Fork</b>\nfen: r3k3/8/8\n```\n\nLast."} />);
    expect(shown).toMatch(/First\..*plugin-widget.*Last\./s);
    expect(shown).toContain("&lt;b&gt;Fork&lt;/b&gt;");
    for (const raw of ["fen:", "kind:", "<pre", "<b>"]) expect(shown).not.toContain(raw);
  });
});
