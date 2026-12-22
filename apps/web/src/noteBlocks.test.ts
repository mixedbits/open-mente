import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { NoteBlocks, toggleBlock, type Block } from "./noteBlocks.ts";

// The block buttons change the caret's own line only (FX4).

type J = { type: string; text?: string; attrs?: Record<string, unknown>; content?: J[] };
const br: J = { type: "hardBreak" };
const inline = (parts: (string | J)[]) => parts.map((p) => (typeof p === "string" ? { type: "text", text: p } : p));
const p = (...parts: (string | J)[]): J => ({ type: "paragraph", ...(parts.length ? { content: inline(parts) } : {}) });
const h = (...parts: (string | J)[]): J => ({ type: "heading", attrs: { level: 2 }, content: inline(parts) });
const ul = (...items: J[]): J => ({ type: "bulletList", content: items.map((i) => ({ type: "listItem", content: [i] })) });

/** The document in short: h2(…), p(…), ul(li(…)), "/" for a soft break. */
const brief = (n: J): string => {
  if (n.type === "text") return n.text!;
  if (n.type === "hardBreak") return "/";
  const name = { doc: "", heading: `h${n.attrs?.level}`, paragraph: "p", bulletList: "ul", orderedList: "ol", listItem: "li", blockquote: "quote", codeBlock: "code" }[n.type] ?? n.type;
  const inside = (n.content ?? []).map(brief).join(["doc", "bulletList", "orderedList"].includes(n.type) ? " " : "");
  return n.type === "doc" ? inside : `${name}(${inside})`;
};

/** Presses a button with the caret after `at` (or `at` selected, or from it to the end of `select`), and gives the document. (The empty last line the editor keeps is left out.) */
function press(content: J[], at: string, block: Block, select: boolean | string = false): { doc: string; caretIn: string } {
  const editor = new Editor({ element: null, extensions: [StarterKit.configure({ trailingNode: false }), NoteBlocks], content: { type: "doc", content } });
  const find = (words: string) => {
    let from = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes(words)) from = pos + node.text!.indexOf(words);
    });
    return from;
  };
  const from = find(at);
  const last = typeof select === "string" ? select : at;
  editor.commands.setTextSelection(select ? { from, to: find(last) + last.length } : from + at.length);
  toggleBlock(editor, block);
  const { $from } = editor.state.selection;
  return { doc: brief(editor.getJSON() as J), caretIn: $from.parent.textContent };
}

describe("the note editor's block buttons (FX4)", () => {
  it("change the line after a soft break, not the heading above it", () => {
    expect(press([h("Title", br, "body")], "body", "h2").doc).toBe("h2(Title) p(body)");
    expect(press([h("Title", br, "one")], "one", "bullets").doc).toBe("h2(Title) ul(li(p(one)))");
    expect(press([p("above", br, "here", br, "below")], "here", "h2")).toEqual({ doc: "p(above) h2(here) p(below)", caretIn: "here" });
    expect(press([p("above", br, "here", br, "below")], "above", "bullets")).toEqual({ doc: "ul(li(p(above))) p(here/below)", caretIn: "above" });
  });

  it("start a list, quote or code under a heading, which stays one", () => {
    expect(press([h("Title")], "Title", "bullets").doc).toBe("h2(Title) ul(li(p()))");
    expect(press([h("Title"), p()], "Title", "numbers").doc).toBe("h2(Title) ol(li(p()))");
    expect(press([h("Title"), p("text")], "Title", "quote").doc).toBe("h2(Title) quote(p()) p(text)");
    expect(press([h("Title")], "Title", "code").doc).toBe("h2(Title) code()");
    // Selected, it is what is to be changed.
    expect(press([h("Title")], "Title", "bullets", true).doc).toBe("ul(li(p(Title)))");
  });

  it("take a line out of a list to make it a heading, the rest of the list as it was", () => {
    expect(press([ul(p("one"), p("two"), p("three"))], "two", "h2").doc).toBe("ul(li(p(one))) h2(two) ul(li(p(three)))");
    expect(press([ul(p("one"), p("two"))], "two", "bullets").doc).toBe("ul(li(p(one))) p(two)");
    expect(press([ul(p("one", br, "two"))], "two", "h2").doc).toBe("ul(li(p(one))) h2(two)");
    expect(press([ul(p("one", br, "two"))], "two", "bullets").doc).toBe("ul(li(p(one))) p(two)");
  });

  it("still turn a heading back into text, and text into a heading", () => {
    expect(press([h("Title")], "Title", "h2").doc).toBe("p(Title)");
    expect(press([h("Title")], "Title", "h3").doc).toBe("h3(Title)");
    expect(press([p("Title")], "Title", "h2").doc).toBe("h2(Title)");
  });

  it("turn a quote or list off from a heading in it", () => {
    const quote = (...content: J[]): J => ({ type: "blockquote", content });
    expect(press([quote(h("T"))], "T", "quote").doc).toBe("h2(T)");
    expect(press([quote(h("T"), p("c"))], "T", "quote").doc).toBe("h2(T) quote(p(c))");
    expect(press([{ type: "bulletList", content: [{ type: "listItem", content: [p("a"), h("T")] }] }], "T", "bullets").doc).toBe("p(a) h2(T)");
  });

  it("change nothing where they can't be used", () => {
    expect(press([ul(p("one", br, "two"))], "two", "quote").doc).toBe("ul(li(p(one/two)))");
  });

  it("change every selected line, across a nested list too, and no other", () => {
    expect(press([p("one", br, "two", br, "three")], "two", "bullets", "three").doc).toBe("p(one) ul(li(p(two)) li(p(three)))");
    expect(press([p("one", br, "two")], "one", "h2", "two").doc).toBe("h2(one) h2(two)");
    // One quote or code block, its lines kept in it.
    expect(press([p("one", br, "two", br, "three")], "one", "quote", "two").doc).toBe("quote(p(one/two)) p(three)");
    const nested: J = { type: "bulletList", content: [{ type: "listItem", content: [p("a"), ul(p("b"))] }, { type: "listItem", content: [p("e")] }] };
    expect(press([nested], "b", "h2", "e").doc).toBe("ul(li(p(a))) h2(b) h2(e)");
  });

  it("quote a line cut from under a heading as text", () => {
    expect(press([h("T", br, "b")], "b", "quote").doc).toBe("h2(T) quote(p(b))");
  });
});
