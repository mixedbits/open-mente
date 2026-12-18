import type { ChangeOp } from "../library/copy-changes.ts";
import type { Block } from "../library/reader.ts";

/**
 * The operations the research tutor may make on a copy (RT2, D138, DESIGN §13k), as data that code checks, and what a
 * change asked of it holds. RT2's **Fix the text** on a selection is gone (RT6): a change is asked of the tutor in its
 * conversation, and made there.
 */

/** One operation the tutor proposed: what it does, and why code refused it (null when it passed). */
export interface FixOutcome {
  line: string;
  refused: string | null;
}

export interface FixProposal {
  /** The copy it was made for: it is made only to that copy. */
  version: string;
  from: number;
  to: number;
  /** The tutor's words to the learner. */
  reason: string;
  /** The operations that passed code's checks, in order: what is made. */
  ops: ChangeOp[];
  /** Each operation proposed: what it does, and why it was refused when it was. */
  outcomes: FixOutcome[];
  /** The text taken out. */
  taken: string[];
  /** The author's own text it takes out whole, each sentence or block (RT4). */
  authorText: string[];
  /** The blocks as they are, and as they would be. */
  before: Block[];
  after: Block[];
}

/** The operations the tutor may propose, as its instructions name them (RT2, RT3). */
export const OPERATIONS = `The operations, naming blocks by the numbers given:
- {"op": "remove", "block": 12}: take out a whole block (a site's buttons, a cookie line, a page number on a line of its own).
- {"op": "remove_sentence", "block": 12, "sentence": "..."}: take out whole sentences, copied exactly.
- {"op": "take_out", "block": 12, "text": "..."}: take out a run inside the text, copied exactly, when it is page text repeated at the start or end of other blocks (a running head or foot), text in another script than the words around it (a translation set in the text), or text standing between sentences (a site's "Click now" before a sentence starts). Nothing else: the author's sentences stay whole.
- {"op": "move", "blocks": [14, 15], "after": 11}, or "before" in place of "after": move blocks that are next to each other.
- {"op": "split", "block": 12, "startsWith": "..."}: split a block in two; "startsWith" is the start of the second part, copied exactly from the block as earlier operations leave it.
- {"op": "merge", "blocks": [12, 13]}: one block from blocks next to each other, in the author's order (a paragraph cut in two).
- {"op": "retype", "block": 12, "to": "paragraph" | "heading" | "item" | "quote"}.
- {"op": "table", "blocks": [12, 13, 14], "caption": "...", "head": 1, "rows": [["cell", "cell"], ["cell", "cell"]]}: one table from blocks that hold a table's text. The caption and cells hold exactly those blocks' words, in their order; "head" is how many rows at the top are headers; every row has the same number of cells.
- {"op": "join", "block": 12, "word": "exam- ple"}: join a word split at a line end. Add "hyphen": true when the hyphen belongs to the word ("well- known" → "well-known").
- {"op": "repair", "block": 12, "from": "â€™"}: repair characters read wrongly; the app works out what they were.`;
