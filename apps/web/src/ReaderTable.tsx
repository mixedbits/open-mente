import type { ReactNode } from "react";
import type { SnapshotBlock, TextStyle } from "./api.ts";
import { bare, locate, type Anchor } from "./marks.ts";

/**
 * A table of a saved copy in the reader (OV4). Its text is kept in Markdown for the tutor, so what the learner selected
 * in the table on the page is found in it by letters and digits, as the gateway checks quotes.
 */

/** A table's texts as the page shows them: its caption (or ""), then its cells. A place in them counts them as joined by a line break. */
const textsOf = (block: SnapshotBlock): string[] => [block.caption ?? "", ...(block.rows ?? []).flat().map((cell) => cell.text)];

/** A block's letters and digits; for a table, with the place of each in its texts. Made once for each block. */
interface Letters {
  text: string;
  at: number[];
}
const known = new WeakMap<SnapshotBlock, Letters>();
function lettersOf(block: SnapshotBlock): Letters {
  const before = known.get(block);
  if (before) return before;
  const letters: Letters = block.type === "table" ? lettersIn(textsOf(block).join("\n")) : { text: bare(block.text), at: [] };
  known.set(block, letters);
  return letters;
}
function lettersIn(shown: string): Letters {
  const letters: string[] = [];
  const at: number[] = [];
  let place = 0;
  for (const character of shown) {
    const letter = bare(character);
    for (let unit = 0; unit < letter.length; unit++) at.push(place + unit);
    letters.push(letter);
    place += character.length;
  }
  return { text: letters.join(""), at };
}

/** Does the block hold these words? */
export function blockHolds(block: SnapshotBlock, words: string): boolean {
  if (block.type !== "table") return block.text.includes(words);
  const wanted = bare(words);
  return wanted.length >= 3 && lettersOf(block).text.includes(wanted);
}

/** Where a passage is in a table's texts, from and to; null when it isn't there. With an anchor, the place whose surroundings fit best. */
export function spanInTable(block: SnapshotBlock, quote: string, anchor: Anchor | null): [number, number] | null {
  const { text, at } = lettersOf(block);
  const found = locate({ text, at: [] }, quote, anchor);
  return found && [at[found[0]]!, at[found[1] - 1]! + 1];
}

/** A copy's letters and digits, and where each block's end. Made once for each copy. */
const knownCopies = new WeakMap<SnapshotBlock[], { text: string; ends: number[] }>();
function lettersOfCopy(blocks: SnapshotBlock[]): { text: string; ends: number[] } {
  const before = knownCopies.get(blocks);
  if (before) return before;
  const texts = blocks.map((block) => lettersOf(block).text);
  let end = 0;
  const copy = { text: texts.join(""), ends: texts.map((text) => (end += text.length)) };
  knownCopies.set(blocks, copy);
  return copy;
}

/** The block a passage was highlighted in, by the words around it; null when that can't be told. */
export function blockOfHighlight(blocks: SnapshotBlock[], quote: string, anchor: Anchor | null): number | null {
  if (!anchor) return null;
  const { text, ends } = lettersOfCopy(blocks);
  const found = locate({ text, at: [] }, quote, anchor);
  return found && ends.findIndex((end) => end > found[0]);
}

type Span = [number, number];

/** The table itself. `spans`: the marked places in its texts. `render`: a text with its marks, its formulas typeset. */
export function ReaderTable({
  block,
  spans = [],
  className = "",
  title,
  mark = null,
  render,
}: {
  block: SnapshotBlock;
  spans?: Span[];
  className?: string;
  /** Said on hover: the tutor's words (RT8). */
  title?: string | undefined;
  /** A mark in the margin, when a change touched the table (RT3). */
  mark?: ReactNode;
  render: (text: string, spans: Span[], styles?: TextStyle[]) => ReactNode;
}) {
  let next = 0;
  /** The next of the table's texts, with the part of each mark that is in it. */
  const shown = (text: string, styles?: TextStyle[]) => {
    const start = next;
    next += text.length + 1;
    return render(text, spans.map(([from, to]): Span => [from - start, to - start]).filter(([from, to]) => Math.max(from, 0) < Math.min(to, text.length)), styles);
  };
  const caption = shown(block.caption ?? "");
  return (
    <div className={`reader-table ${className}`} title={title}>
      {mark}
      <table>
        {block.caption && <caption>{caption}</caption>}
        <tbody>
          {block.rows?.map((cells, r) => (
            <tr key={r}>
              {cells.map((cell, c) => {
                const Cell = cell.header ? "th" : "td";
                const scope = r < (block.head ?? 0) ? "col" : "row";
                return (
                  <Cell key={c} colSpan={cell.columns} rowSpan={cell.rows} scope={cell.header && scope}>
                    {shown(cell.text, cell.styles)}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
