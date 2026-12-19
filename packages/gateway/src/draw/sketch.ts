import { fitScale, hasDrawing, inkFor, read, SKETCH_BRIEF, SKETCH_HELP, sizeOfStill, still } from "@openmente/sketch";
import type { Drawn } from "./drawings.ts";

/**
 * The sketchbook in the tutors (SK2, D139). A tutor is told the whole drawing language only in a turn that asks for a
 * picture, after the learner's words: its instructions stay the same from one turn to the next, so a provider's cache
 * of them (and of a research space's copies, RT1) still holds. The tutors that reply in text (a lesson's, practice's)
 * carry a short rule and the language's core in their instructions too, so they can draw unasked (SK13).
 */

/** Joined as one choice in a regular expression. */
const anyOf = (words: string[]) => `(?:${words.join("|")})`;

/** Where a request starts: the start of the turn or a sentence, or after "can you", "please", "you to", "let's", "help me". */
const REQUEST_START = String.raw`(?:^\s*|[.!?;:]\s+|\b(?:can|could|would|will) you\s+(?:please\s+)?|\bplease\s+|\byou to\s+|\blet's\s+|\bhelp me\s+)`;

/** English verbs that ask for a picture. Not "draw a conclusion", "draw on", "draw blood". */
const DRAW_VERB = String.raw`(?:draw|sketch|visuali[sz]e|illustrate|diagram)(?!\s+(?:a\s+)?(?:conclusions?|inferences?|on|upon|blood|attention)\b)`;

/** One of those verbs, said as a request: "draw the water cycle", "can you sketch it". Not "the author draws on Kant". */
const ASKED_TO_DRAW = new RegExp(`${REQUEST_START}${DRAW_VERB}(?![\\p{L}])`, "iu");

/** Verbs that ask for a thing to be made or shown, in the six languages. */
const MAKE_VERBS = ["make", "give", "create", "do", "draw", "show", "haz", "hazme", "hacer", "muéstrame", "faire", "fais", "montre-moi", "mach", "zeig", "zeige", "fammi", "fai", "fare", "mostrami", "faça", "fazer"];
/** What a picture is called, in the six languages. */
const PICTURE_NOUNS = ["picture", "drawing", "diagram", "sketch", "chart", "illustration", "schema", "dibujo", "diagrama", "esquema", "dessin", "schéma", "bild", "zeichnung", "skizze", "diagramm", "disegno", "diagramma", "schizzo", "desenho"];
const ARTICLES = ["a", "an", "the", "un", "una", "une", "el", "le", "la", "ein", "eine", "einen", "das", "die", "il", "lo", "um", "uma", "o"];

/** A picture asked to be made or shown: "make me a diagram of the cell", "faire un schéma", "give us a quick sketch". */
const ASKED_FOR_A_PICTURE = new RegExp(
  String.raw`(?<!\p{L})${anyOf(MAKE_VERBS)}(?:\s+(?:me|us|mir|moi))?\s+(?:${anyOf(ARTICLES)}\s+)?(?:\p{L}+\s+)?${anyOf(PICTURE_NOUNS)}s?(?!\p{L})`,
  "iu",
);

/**
 * Words that ask for a picture wherever they are: "a picture of", "show me what a neuron looks like", a scheme in
 * Spanish or French, and the verbs to draw or sketch in Spanish, Portuguese, French, German and Italian.
 */
const PICTURE_WORDS = [
  "picture of",
  String.raw`show (?:me|us) what\b.*\blooks? like`,
  "esquema",
  "schéma",
  "dib[uú]ja(?:me|r|lo|la)?",
  "desenh(?:e|a|ar)(?:-me)?",
  "dessine(?:-moi|r)?",
  "zeichnen?",
  String.raw`skizzier\p{L}*`,
  "disegna(?:re|mi)?",
];
const SAYS_PICTURE = new RegExp(String.raw`(?<!\p{L})${anyOf(PICTURE_WORDS)}(?!\p{L})`, "iu");

/**
 * Whether a learner's turn asks for something to be drawn: a verb to draw said as a request, a picture asked to be
 * made or shown, or words that mean a picture. Only the noun ("the sketch in the paper", "a Zeichnung") or "show me"
 * alone ("show me how to solve it") doesn't count.
 */
export function asksToDraw(text: string): boolean {
  return ASKED_TO_DRAW.test(text) || ASKED_FOR_A_PICTURE.test(text) || SAYS_PICTURE.test(text);
}

/** What a turn that asks for a picture carries after the learner's words. */
function sketchNote(placement: string): string {
  const where = placement ? ` ${placement}` : "";
  return `\n\n(If a picture would help answer this, you can draw one: ${SKETCH_HELP}${where})`;
}

/**
 * The sketch help for a turn, to add after the learner's words: empty unless they ask for a picture. `placement`: where
 * a tutor that replies in JSON puts the block.
 */
export function sketchHelpFor(asked: string, placement = ""): string {
  if (!asksToDraw(asked)) return "";
  return sketchNote(placement);
}

/**
 * The help's tokens, at about four characters a token (with the longest placement): what a turn that asks for a
 * picture adds to its input, counted at the high end of a tutor's estimate.
 */
export const SKETCH_HELP_TOKENS = Math.ceil((sketchNote("").length + 300) / 4);

/**
 * What a tutor that replies in text is told in its instructions, every turn (SK13): it may draw unasked when a picture
 * helps, under the rules its words keep, with the language's core. In the instructions, so it is part of what a provider
 * caches and costs little after the first turn; the whole help still comes after a turn that asks for a picture.
 */
export const SKETCH_RULE = `You can draw. When a picture would make a point clearer than words (a process, a structure, a relationship, a comparison), draw a small one in your reply, even unasked; most replies need none. A picture keeps every rule your words keep: it never works out, shows or hints at the answer to a problem the learner is solving or to a check question. ${SKETCH_BRIEF}`;

/** What the rule adds to every call's input, at about four characters a token. */
export const SKETCH_RULE_TOKENS = Math.ceil(SKETCH_RULE.length / 4);

/** What a sketch may add to a reply's output, at the high end: a long one, about 8,000 characters (SK13). */
export const SKETCH_OUTPUT_TOKENS = 2000;

/** A sketch block in Markdown: its fence, on a line of its own, and its lines up to the closing fence. */
const SKETCH_BLOCK = /```sketch[ \t]*\n([\s\S]*?)```/gi;

/** The lines of each sketch block in a text, as written. */
export function sketchBlocks(text: string): string[] {
  return [...text.matchAll(SKETCH_BLOCK)].map((m) => m[1] ?? "");
}

/** The size the package gives the picture, from its own `<svg …>` (written by code, so always there). */
function sizeOf(svg: string): { width: number; height: number } {
  const size = /^<svg [^>]*width="([\d.]+)" height="([\d.]+)"/.exec(svg);
  return { width: Number(size?.[1] ?? 200), height: Number(size?.[2] ?? 120) };
}

/**
 * A sketch as a still picture, as it ends, with its words: for the phone and paper, where nothing moves. Null when
 * nothing in it could be drawn. The SVG is built by the package from numbers and escaped labels only.
 */
export function sketchIn(block: string): Drawn | null {
  const scene = read(block);
  if (!hasDrawing(scene)) return null;
  const { svg, words } = still(scene);
  return { svg, ...sizeOf(svg), alt: words || "A sketch." };
}

/** Points on paper to a CSS pixel. */
const POINTS_A_PIXEL = 0.75;

/**
 * A sketch's still fitted to a column on paper (DW2, D160), sizes in points: scaled as a card that wide would scale
 * it, with its text and strokes grown no more than the page's rule allows. Paper can't scroll, so a picture wider
 * than the column at its least size is shrunk to it. Null when nothing in it could be drawn.
 */
export function sketchOnPaper(block: string, columnPoints: number): { svg: string; width: number; height: number } | null {
  const scene = read(block);
  if (!hasDrawing(scene)) return null;
  const plain = still(scene).svg;
  const size = sizeOfStill(plain);
  const column = columnPoints / POINTS_A_PIXEL;
  const scale = Math.min(fitScale(size, column), column / size.width);
  const ink = inkFor(scale);
  const svg = ink === 1 ? plain : still(scene, { ink }).svg;
  return { svg, width: size.width * scale * POINTS_A_PIXEL, height: size.height * scale * POINTS_A_PIXEL };
}
