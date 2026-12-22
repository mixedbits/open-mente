import { Extension, type Editor, type SingleCommands } from "@tiptap/core";
import { TextSelection, type Transaction } from "@tiptap/pm/state";

/**
 * What the note editor's block buttons (Heading, lists, Quote, Code) do to the text around the caret (FX4). A button
 * changes the line the caret is on, as it looks on the page, and nothing above or below it:
 * - a line ended with Shift+Enter is a line of its own, though the document has it in one block with those around it;
 * - a list, quote or code asked for from a heading's line starts under the heading, which stays one;
 * - a heading asked for in a list takes that line out of the list.
 */

/**
 * Gives the selected lines a block of their own: the soft breaks just before and after them become block ends, and with
 * `each`, so do those between them. Says whether there was one before them.
 */
export function ownLines(tr: Transaction, each: boolean): boolean {
  if (!(tr.selection instanceof TextSelection)) return false;
  const { $from, $to } = tr.selection;
  let { from, to } = tr.selection;
  const breaks: number[] = [];
  tr.doc.nodesBetween($from.start(), $to.end(), (node, pos) => void (node.type.name === "hardBreak" && breaks.push(pos)));
  const before = breaks.findLast((at) => at < from && at >= $from.start());
  const after = breaks.find((at) => at >= to && at < $to.end());
  const cuts = breaks.filter((at) => at === before || at === after || (each && at >= from && at < to));
  // From the last to the first, so the ones still to cut stay where they are.
  for (const at of cuts.reverse()) {
    // In a list, a line of its own is an item of its own.
    const depth = tr.doc.resolve(at).node(-1).type.name === "listItem" ? 2 : 1;
    tr.delete(at, at + 1).split(at, depth);
    const moved = 2 * depth - 1;
    if (at < from) from += moved;
    if (at < to) to += moved;
  }
  if (cuts.length) tr.setSelection(TextSelection.create(tr.doc, from, to));
  return before !== undefined;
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
  const lines = block !== "quote" && block !== "code";
  // One command after another, not a chain: a chain's steps share the selection it began with. (Undo takes them back together.)
  editor.commands.focus();
  editor.commands.command(({ tr }) => {
    // (Turned off, or in a list, which can't hold these: nothing is made ready for it.)
    if (editor.isActive(NAMES[block]) && !lines) return true;
    if (!lines && tr.selection.$from.node(-1)?.type.name === "listItem") return true;
    const cut = ownLines(tr, lines);
    if (block === "h2" || block === "h3") return true;
    // A line cut from under a heading's is text, to be changed as asked: only the heading itself is left alone.
    if (cut && tr.selection.$from.parent.type.name === "heading") tr.setBlockType(tr.selection.from, tr.selection.to, tr.doc.type.schema.nodes.paragraph!);
    else if (!editor.isActive(NAMES[block])) belowHeading(tr);
    return true;
  });
  return toggles[block](editor.commands);
}

const NAMES: Record<Block, string> = { h2: "heading", h3: "heading", bullets: "bulletList", numbers: "orderedList", quote: "blockquote", code: "codeBlock" };

const toggles: Record<Block, (commands: SingleCommands) => boolean> = {
  h2: (c) => c.toggleHeading({ level: 2 }),
  h3: (c) => c.toggleHeading({ level: 3 }),
  bullets: (c) => c.toggleBulletList(),
  numbers: (c) => c.toggleOrderedList(),
  quote: (c) => c.toggleBlockquote(),
  code: (c) => c.toggleCodeBlock(),
};

/**
 * The same by the keyboard; and Shift+Enter leaves a heading as Enter does, since a heading is one line. (Ahead of the
 * editor's own shortcuts, and listed after the `@` menu, whose keys come first while it is open.)
 */
export const NoteBlocks = Extension.create({
  name: "noteBlocks",
  priority: 101,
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
