import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NoteCard } from "./note.tsx";
import type { PhoneState } from "./usePhone.ts";

const phone = (over: Partial<PhoneState>) => ({ canNote: true, noting: null, addNote: async () => true, newNote: () => {}, busy: null, ...over }) as unknown as PhoneState;

describe("a photo of my notes, to the notebook (PT2)", () => {
  it("is offered on a lesson's link, to take with the camera", () => {
    expect(renderToStaticMarkup(<NoteCard phone={phone({ canNote: false })} />)).toBe("");
    const html = renderToStaticMarkup(<NoteCard phone={phone({})} />);
    expect(html).toContain("Add to my notebook");
    expect(html).toContain("Take a photo of my notes");
    expect(html).toContain('capture="environment"');
  });

  it("adds the next photo as a page of the note kept, until a new one is started", () => {
    const html = renderToStaticMarkup(<NoteCard phone={phone({ noting: { noteId: 7, pages: 2, title: "Ch. 3" } })} />);
    expect(html).toContain("“Ch. 3”, 2 pages");
    expect(html).toContain("Take a photo of the next page");
    expect(html).toContain("Start a new note");
  });
});
