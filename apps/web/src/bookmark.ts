import type { Bookmark } from "./api.ts";
import { bare, textIndex, toRange } from "./marks.ts";
import type { CopyLetters } from "./originalPage.ts";

export type Passage = Pick<Bookmark, "words" | "before" | "after">;

function passage(text: string, at: number): Passage {
  return {
    words: text.slice(at, at + 48),
    before: text.slice(Math.max(0, at - 48), at),
    after: text.slice(at + 48, at + 96),
  };
}

/** First block that starts after the match, less one. Several picture blocks can have the same start. */
function blockAt(copy: CopyLetters, at: number) {
  let lo = 0, hi = copy.starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (copy.starts[mid]! <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** A repeated line in a long block is distinguished by its neighbours, then its position. */
export function matchBookmark(copy: CopyLetters, mark: Bookmark) {
  const key = bare(mark.words);
  if (!key) return null;
  const text = copy.letters;
  for (const probe of [key, key.slice(0, 16)]) {
    const tail = key.slice(probe.length) + mark.after;
    let best: { block: number; offset: number; distance: number; score: number; fraction: number } | null = null;
    for (let at = text.indexOf(probe); at >= 0; at = text.indexOf(probe, at + 1)) {
      const block = blockAt(copy, at);
      const start = copy.starts[block]!;
      const length = (copy.starts[block + 1] ?? text.length) - start;
      const fraction = (at - start) / length;
      const distance = mark.block === null ? 0 : Math.abs(block - mark.block);
      let l = 0, r = 0;
      while (l < mark.before.length && text[at - l - 1] === mark.before[mark.before.length - l - 1]) l++;
      while (r < tail.length && text[at + probe.length + r] === tail[r]) r++;
      const score = l + r - Math.abs(fraction - mark.fraction);
      if (!best || distance < best.distance || (distance === best.distance && score > best.score)) {
        best = { block, offset: at - start, distance, score, fraction };
      }
    }
    if (best) return best;
    if (key.length <= 16) break;
  }
  return null;
}

export function fromOriginal(copy: CopyLetters, place: Passage): Bookmark | null {
  if (!place.words) return null;
  const mark = { ...place, block: null, fraction: 0, page: null };
  const match = matchBookmark(copy, mark);
  return match ? { ...mark, block: match.block, fraction: match.fraction } : mark;
}

type Index = ReturnType<typeof textIndex>;
const boxAt = (index: Index, at: number) => toRange(index, [at, at + 1]).getBoundingClientRect();

/** Find the first line whose centre is on screen. The tutor's quarter-window threshold would drift on every Move. */
export function inReader(article: HTMLElement, copy: CopyLetters): Bookmark | null {
  const block = Array.from(article.children).findIndex((el) => el.getBoundingClientRect().bottom > 0);
  const el = article.children[block];
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const fraction = Math.max(0, -rect.top / rect.height);
  const index = textIndex(el);
  let lo = 0, hi = index.text.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const box = boxAt(index, mid);
    if (box.top + box.bottom < 0) lo = mid + 1;
    else hi = mid;
  }
  const words = index.text.length ? passage(copy.letters, copy.starts[block]! + Math.min(lo, index.text.length - 1)) : passage("", 0);
  return { ...words, block, fraction, page: null };
}

export function restoreReader(article: HTMLElement, copy: CopyLetters, mark: Bookmark): string {
  const match = matchBookmark(copy, mark);
  if (!match && mark.block === null) return "This bookmark is only on the Original page.";
  const block = match?.block ?? Math.min(mark.block!, article.children.length - 1);
  const el = article.children[block];
  if (!el) return "This page has changed. The bookmark could not be found.";
  const index = textIndex(el);
  const rect = el.getBoundingClientRect();
  const line = match && index.at[match.offset] ? boxAt(index, match.offset) : null;
  window.scrollBy(0, Math.round(line ? line.top : rect.top + rect.height * mark.fraction));
  return !line && mark.words ? "This page has changed. Showing the saved block." : "At your bookmark.";
}
