import { Extension, type Editor, type SingleCommands } from "@tiptap/core";
import { TextSelection, type Transaction } from "@tiptap/pm/state";

/**
 * What the note editor's block buttons (Heading, lists, Quote, Code) do to the text around the caret (FX4). A button
 * changes the line the caret is on, as it looks on the page, and nothing above or below it:
 * - a line ended with Shift+Enter is a line of its own, though the document has it in one block with those around it;
 * - a list, quote or code asked for from a heading's line starts under the heading, which stays one;
 * - a heading asked for in a list takes that line out of the list.
 */

/** Gives the selected lines blocks of their own: the soft breaks just before and after them become block ends. Says whether there was one before them. */
export function ownLines(tr: Transaction): boolean {
  if (!(tr.selection instanceof TextSelection)) return false;
  const { $to } = tr.selection;
  let { from, to } = tr.selection;
  // In a list, a line of its own is an item of its own.
  const cut = (at: number) => {
    const depth = tr.doc.resolve(at).node(-1).type.name === "listItem" ? 2 : 1;
    tr.delete(at, at + 1).split(at, depth);
    return 2 * depth - 1;
  };
  let after: number | null = null;
  $to.parent.forEach((node, offset) => {
    if (after === null && node.type.name === "hardBreak" && offset >= $to.parentOffset) after = $to.start() + offset;
  });
  if (after !== null) cut(after);
  // (Asked of the document as it is now; what is before the caret hasn't moved.)
  const $from = tr.doc.resolve(from);
  let before: number | null = null;
  $from.parent.forEach((node, offset) => {
    if (node.type.name === "hardBreak" && offset < $from.parentOffset) before = $from.start() + offset;
  });
  if (before !== null) {
    const moved = cut(before);
    from += moved;
    to += moved;
  }
  if (after !== null || before !== null) tr.setSelection(TextSelection.create(tr.doc, from, to));
  return before !== null;
}

/** With the caret (nothing selected) on a heading that has words: on to an empty line under it, made when there is none. */
export function belowHeading(tr: Transaction): void {
  const { $from, empty } = tr.selection;
  if (!empty || $from.parent.type.name !== "heading" || !$from.parent.content.size) return;
  const under = $from.after();
  const next = tr.doc.resolve(under).nodeAfter;
  const paragraph = tr.doc.type.schema.nodes.paragraph!;
  if (next?.type !== paragraph || next.content.size) tr.insert(under, paragraph.create());
  tr.setSelection(TextSelection.create(tr.doc, under + 1));
}

export type Block = "h2" | "h3" | "bullets" | "numbers" | "quote" | "code";

/** Make the caret's line this kind of block, or plain text again when it is one. */
export function toggleBlock(editor: Editor, block: Block): boolean {
  const heading = block === "h2" || block === "h3";
  // One command after another, not a chain: a chain's steps share the selection it began with. (Undo takes them back together.)
  editor.commands.focus();
  editor.commands.command(({ tr }) => {
    // A line cut from under a heading's is the learner's text, to be changed as asked: only the heading itself is left alone.
    if (!ownLines(tr) && !heading) belowHeading(tr);
    return true;
  });
  // (As deep as lists go in a note.)
  for (let i = 0; heading && i < 10 && editor.state.selection.$from.node(-1)?.type.name === "listItem"; i++) if (!editor.commands.liftListItem("listItem")) break;
  return toggles[block](editor.commands);
}

const toggles: Record<Block, (commands: SingleCommands) => boolean> = {
  h2: (c) => c.toggleHeading({ level: 2 }),
  h3: (c) => c.toggleHeading({ level: 3 }),
  bullets: (c) => c.toggleBulletList(),
  numbers: (c) => c.toggleOrderedList(),
  quote: (c) => c.toggleBlockquote(),
  code: (c) => c.toggleCodeBlock(),
};

/** The same by the keyboard; and Shift+Enter leaves a heading as Enter does, since a heading is one line. */
export const NoteBlocks = Extension.create({
  name: "noteBlocks",
  priority: 1000,
  addKeyboardShortcuts() {
    const press = (block: Block) => () => toggleBlock(this.editor, block);
    const leaveHeading = () => this.editor.isActive("heading") && this.editor.commands.splitBlock();
    return {
      "Mod-Alt-2": press("h2"),
      "Mod-Alt-3": press("h3"),
      "Mod-Shift-8": press("bullets"),
      "Mod-Shift-7": press("numbers"),
      "Mod-Shift-b": press("quote"),
      "Mod-Alt-c": press("code"),
      "Shift-Enter": leaveHeading,
      "Mod-Enter": leaveHeading,
    };
  },
});
