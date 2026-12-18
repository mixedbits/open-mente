/**
 * A clean-up asked of the research tutor in the conversation (RT5, D138, DESIGN §13k): "clean up this copy", "tidy
 * this up", "clean section 2". It is a change request like any other (RT3), sent in one call, with fixed words that
 * ask only for what a reading gets wrong: page furniture, split words, broken tables, characters read wrongly, blocks of
 * the wrong kind. Asked in general like this, nothing of the author's is taken out whole. The tutor makes it at once,
 * as a version of the copy that Undo takes back (RT6).
 */

/** What a clean-up asks for when the learner names nothing more: how the copy was read, never what the author wrote. */
export const CLEAN_UP_DEFAULT =
  "Clean up how this copy was read, and nothing else: take out page furniture (running heads and feet, page numbers, a site's menus, buttons and notices), join words split at a line end, rebuild tables that came out as lines, repair characters read wrongly, and give blocks read as the wrong kind their kind (a heading read as a paragraph, a list item read as a paragraph). Leave the author's own text as it is.";

/** The words a clean-up of the whole copy is asked with. */
export const CLEAN_UP_THIS_COPY = "Clean up this copy";

/** Words that ask for a clean-up: cleaning, tidying, or the copy's formatting. */
const CLEAN_UP_VERBS = new Set(["clean", "cleanup", "tidy", "tidyup", "format", "formatting", "reformat"]);

/**
 * Words that say nothing about what to clean: politeness, the copy itself, a section by its number, how it should
 * read in the end ("so it reads well"), and the copy's formatting or layout as a whole.
 */
const SAYS_NOTHING_MORE = new Set([
  ...CLEAN_UP_VERBS,
  ...["please", "pls", "can", "could", "would", "will", "you", "now", "just", "also", "a", "bit", "little", "for", "me", "us"],
  ...["thanks", "thank", "thx", "ok", "okay", "hey", "hi", "i", "we", "d", "like", "want", "need", "let", "lets", "s", "again"],
  ...["up", "this", "that", "the", "my", "it", "its", "whole", "entire", "all", "of", "and", "here", "current", "fix", "do", "some"],
  ...["copy", "text", "document", "doc", "page", "article", "section", "sections", "part", "parts", "layout", "mess", "messy"],
  ...["so", "to", "make", "reads", "read", "looks", "look", "well", "better", "nicely", "nice", "nicer", "properly", "cleaner", "readable", "easier", "easy"],
]);

/**
 * A request for a clean-up in general: cleaning, tidying or formatting, and nothing more than the copy or a section
 * named, said politely or with how it should read ("clean up this copy, thanks", "Please clean up the formatting",
 * "tidy up this article's text", "clean this up so it reads well", "clean section 2"). One that names what to change
 * ("clean up the tables", "remove the sidebar", "reword section 2") is asked in its own words, as any request.
 */
export function isGeneralCleanUp(request: string): boolean {
  const words = request.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.some((w) => CLEAN_UP_VERBS.has(w))) return false;
  return words.every((w, i) => (isNumber(w) ? numbersASection(words, i) : SAYS_NOTHING_MORE.has(w)));
}

const isNumber = (word: string) => /^\d{1,3}$/.test(word);
const NAMES_A_SECTION = new Set(["section", "sections", "part", "parts", "and"]);

/** A number that is a section's ("section 2", "sections 2 and 3"), not a page's or anything else ("page 3" says what to clean). */
function numbersASection(words: string[], i: number): boolean {
  const before = words[i - 1];
  if (before === undefined) return false;
  return NAMES_A_SECTION.has(before) || isNumber(before);
}

