import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReadPhotos, unreadPictures } from "./Notebooks.tsx";

const image = (src: string, read = false) => ({ type: "image", attrs: { src, ...(read ? { read } : {}) } });

describe("read a note's photos (PT2b)", () => {
  it("is offered for the pictures not read yet, each once", () => {
    const doc = { type: "doc", content: [image("data:image/jpeg;base64,AA"), image("data:image/jpeg;base64,AA"), image("data:image/png;base64,BB", true), image("data:image/svg+xml;charset=utf-8,x"), { type: "bulletList", content: [{ type: "listItem", content: [image("data:image/png;base64,CC")] }] }] };
    expect(unreadPictures(doc)).toBe(2);
    expect(renderToStaticMarkup(<ReadPhotos doc={doc} reading={false} onRead={() => {}} />)).toContain("Read the 2 photos");
    expect(renderToStaticMarkup(<ReadPhotos doc={{ type: "doc", content: [image("data:image/png;base64,BB", true)] }} reading={false} onRead={() => {}} />)).toBe("");
  });
});
