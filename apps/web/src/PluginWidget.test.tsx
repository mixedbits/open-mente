import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WidgetView } from "@openmente/plugin-sdk";
import { textToDoc } from "./api/notes.ts";
import { MathText } from "./MathText.tsx";
import { readFrameMessage, WidgetFigure } from "./PluginWidget.tsx";

const kept: WidgetView = { state: "on", plugin: "chess", name: "Chess", title: "The Ruy Lopez", svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', words: 'A board with "e4".', frame: false };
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

  it("runs in the plugin's own page, sealed, with its picture there until that has drawn", () => {
    const shown = renderToStaticMarkup(<WidgetFigure view={{ ...kept, frame: true }} block={"kind: chess.board"} />);
    expect(shown).toMatch(/<iframe src="\/interactive\/plugin\/chess"[^>]* sandbox="allow-scripts"/);
    expect(shown).toContain("height:0");
    expect(shown).toContain("<img");
    expect(html({})).not.toContain("<iframe");
    expect(readFrameMessage({ om: "widget", type: "size", height: 312.2 })).toEqual({ height: 313 });
    expect(readFrameMessage({ om: "widget", type: "size", height: 1e9 })).toEqual({ height: 1600 });
    expect(readFrameMessage({ om: "widget", type: "failed" })).toBe("failed");
    expect(readFrameMessage({ om: "widget", type: "ask", id: 2, data: { elo: 1200 } })).toEqual({ ask: 2, data: { elo: 1200 } });
    expect(readFrameMessage({ om: "widget", type: "ask", id: 7, data: {}, extended: true })).toEqual({ ask: 7, data: {}, extended: true });
    expect(readFrameMessage({ om: "widget", type: "ask", id: 7, data: {}, extended: "true" })).toEqual({ ask: 7, data: {} });
    expect(readFrameMessage({ om: "widget", type: "python", id: 2, code: "result = 1" })).toEqual({ python: 2, code: "result = 1" });
    expect(readFrameMessage({ om: "widget", type: "keep", state: [1], words: "A game." })).toEqual({ keep: [1], words: "A game." });
    expect(readFrameMessage({ om: "widget", type: "give", text: "Nf3" })).toEqual({ give: "Nf3" });
    expect(readFrameMessage({ om: "widget", type: "give", text: "N".repeat(3000) })).toBeNull();
    expect(readFrameMessage({ om: "widget", type: "tell", data: { at: 1 } })).toEqual({ tell: { at: 1 } });
    expect(readFrameMessage({ om: "widget", type: "records", id: 3 })).toEqual({ records: 3 });
    expect(readFrameMessage({ om: "widget", type: "record", key: "g1" })).toEqual({ record: "g1", data: null });
    for (const other of [{ om: "widget", type: "ask", id: "2" }, { om: "widget", type: "python", id: 2 }, { om: "widget", type: "keep", state: 1 }, null, "size", { type: "size", height: 3 }, { om: "widget", type: "size", height: "3" }, { om: "widget", type: "size", height: NaN }, { om: "plane", type: "state" }]) expect(readFrameMessage(other)).toBeNull();
  });

  it("stands between the paragraphs round it, and never shows the block's own text", () => {
    const shown = renderToStaticMarkup(<MathText text={"First.\n\n```interactive\nkind: chess.board\ntitle: <b>Fork</b>\nfen: r3k3/8/8\n```\n\nLast."} />);
    expect(shown).toMatch(/First\..*plugin-widget.*Last\./s);
    expect(shown).toContain("&lt;b&gt;Fork&lt;/b&gt;");
    for (const raw of ["fen:", "kind:", "<pre", "<b>"]) expect(shown).not.toContain(raw);
  });

  it("isn't shown as its rows while it is being written, when it was cut off, or when it can't be read", () => {
    const written = "Look:\n\n```interactive\nkind: chess.board\nfen: r3";
    const page = (text: string, live = false) => renderToStaticMarkup(<MathText text={text} live={live} />);
    expect(page(written, true)).toContain("A figure is on its way…");
    expect(page(written)).toContain("A figure here can&#x27;t be shown.");
    expect(page("```interactive")).not.toContain("interactive");
    const odd = page(`A.\n\n\`\`\`interactive\nfen: r3k3\n\`\`\`\n\nB.\n\n\`\`\`interactive\nkind: chess.board\n${"pgn: e4 e5\n".repeat(500)}\`\`\`\n\nC.`);
    expect(odd).toMatch(/A\..*B\..*C\./s);
    for (const shown of [page(written, true), page(written), odd]) for (const raw of ["fen", "pgn", "kind:"]) expect(shown).not.toContain(raw);
    // Other code is code.
    expect(page("```js\nlet interactive = 1;\n```").replace(/<[^>]+>/g, "")).toContain("let interactive = 1;");
  });

  it("is kept in a note as words", () => {
    const doc = JSON.stringify(textToDoc("See:\n\n```interactive\nkind: chess.board\ntitle: A fork\nfen: r3\n```"));
    expect(doc).toContain("A fork (an interactive figure, made with the Chess plugin)");
    expect(doc).not.toContain("fen");
  });
});
