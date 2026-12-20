import { hasDrawing, read, still } from "@openmente/sketch";
import { fencedBlocks } from "@openmente/sketch/fences";
import type { Drawn } from "./drawings.ts";

/**
 * Sketches (SK2, D139): reading a turn for a request to draw, and the `sketch` blocks already written, drawn as stills.
 * From FE4 the tutors are told about figures instead (`figure-rule.ts`) and write no new sketches; the blocks already
 * in lessons and saved replies still draw.
 */

/** Joined as one choice in a regular expression. */
const anyOf = (words: string[]) => `(?:${words.join("|")})`;

/** Where a request starts: the start of the turn or a sentence, or after "can you", "please", "you to", "let's", "help me". */
const REQUEST_START = String.raw`(?:^\s*|[.!?;:]\s+|\b(?:can|could|would|will) you\s+(?:please\s+)?|\bplease\s+|\byou to\s+|\blet's\s+|\bhelp me\s+)`;

/** Verbs to draw, not "draw a conclusion", "draw on", "draw blood". */
const DRAWING_VERB = String.raw`(?:draw|sketch|visuali[sz]e|illustrate|diagram)(?!\s+(?:a\s+)?(?:conclusions?|inferences?|on|upon|blood|attention)\b)`;
/** "Animate", not as the adjective: "animate and inanimate", "animate objects", "Animate, as an adjective, …". */
const ANIMATE_VERB = String.raw`animate(?!\s*[,.]|\s+(?:and|or|objects?|subjects?|entities|entity|nouns?|beings?|things?)\b)`;
/** English verbs that ask for a picture. */
const DRAW_VERB = `(?:${DRAWING_VERB}|${ANIMATE_VERB})`;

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

/** What an animation is called, in the six languages. */
const ANIMATION_NOUNS = ["animation", "animaci[oó]n", "animazione", "anima[çc][ãa]o"];
/** "An animation" in the six languages: the article is needed, as the bare noun is often an industry or an event's. */
const AN_ANIMATION = String.raw`(?:(?:an|a|une|un|una|uma|um|eine|ein)\s+|un['’]\s?)(?:\p{L}+\s+)?${anyOf(ANIMATION_NOUNS)}`;
/**
 * An animation asked to be made or shown: "make an animation of the heart", "fammi un'animazione". Not after "do"
 * ("do the animation jobs pay?"), and only with "an": "hacer la animación de la fiesta" is running it.
 */
const ASKED_FOR_AN_ANIMATION = new RegExp(
  String.raw`(?<!\p{L})${anyOf(MAKE_VERBS.filter((v) => v !== "do"))}(?:\s+(?:me|us|mir|moi))?\s+${AN_ANIMATION}s?(?!\p{L})`,
  "iu",
);

/**
 * Words that ask for a picture wherever they are: "a picture of", "an animation of" in the six languages, "show me what
 * a neuron looks like", a scheme in Spanish or French, and the verbs to draw or sketch in Spanish, Portuguese, French,
 * German and Italian. An animation only with "an" ("the animation of the crowd", "animation de réunion" are its
 * liveliness or an event's), and no verb to animate but the English one (German "animieren" is mostly "to
 * encourage"). Not "step by step": it is far more often said of an explanation than of a picture.
 */
const PICTURE_WORDS = [
  "picture of",
  "an animation of",
  String.raw`une animation (?:de|du|des|d(?=['’]))`,
  "una animaci[oó]n de",
  String.raw`un['’]\s?animazione (?:di|del|dello|della|dei|degli|delle|dell(?=['’]))`,
  "uma anima[çc][ãa]o d[aeo]s?",
  String.raw`eine animation (?:vo[mn]|des|der|zum|zur)`,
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

/** What a drawing is called in English, without the words that also mean something else ("a figure" is often a number, "a schema" a database's). */
const A_DRAWING = String.raw`(?:a|an)\s+(?:\p{L}+\s+)?${anyOf(["diagram", "sketch", "flowchart", "illustration", "infographic", "drawing", "picture", "chart"])}`;
/** Those, and a figure or a visual, when asked to show something as one. */
const A_PICTURE = String.raw`(?:a|an)\s+(?:\p{L}+\s+)?${anyOf(["diagram", "sketch", "flowchart", "illustration", "infographic", "drawing", "picture", "chart", "figure", "visual"])}`;
/** Verbs that ask for a thing to be put in a picture: "show it as a diagram", "explain OLTP with a figure". */
const PUT_VERBS = ["show", "explain", "put", "turn", "present", "draw", "depict", "represent", "lay out", "map out", "make"];
/**
 * A picture asked for in other words: "X me a diagram" whatever the verb (a slip like "dram me a diagram" still asks),
 * something shown, explained or put "as / with / in / into a diagram", and "a diagram, please". Not where a picture
 * is only mentioned: "is it reported in a figure?", "give me a rough figure", "a figure of speech".
 */
const ASKED_FOR_IT_AS_A_PICTURE = new RegExp(
  String.raw`(?<!\p{L})(?:\p{L}+\s+(?:me|us)\s+${A_DRAWING}|${anyOf(PUT_VERBS)}(?:\s+\p{L}+){0,2}\s+(?:as|with|in|into)\s+${A_PICTURE}|${A_DRAWING}s?,?\s+please)(?!\p{L})`,
  "iu",
);

/**
 * Whether a learner's turn asks for something to be drawn: a verb to draw said as a request, a picture asked to be
 * made or shown, or words that mean a picture. Only the noun ("the sketch in the paper", "a Zeichnung") or "show me"
 * alone ("show me how to solve it") doesn't count.
 */
export function asksToDraw(text: string): boolean {
  return ASKED_TO_DRAW.test(text) || ASKED_FOR_A_PICTURE.test(text) || ASKED_FOR_AN_ANIMATION.test(text) || SAYS_PICTURE.test(text) || ASKED_FOR_IT_AS_A_PICTURE.test(text);
}

/**
 * The lines of each sketch block in a text, as written, with where its fence starts: its fence on a line of its own,
 * up to the closing fence, read as the page reads it (`@openmente/sketch/fences`).
 */
export function sketchBlocksAt(text: string): { block: string; at: number }[] {
  return fencedBlocks(text, "sketch").map((f) => ({ block: f.body, at: f.at }));
}

/** The lines of each sketch block in a text, as written. */
export function sketchBlocks(text: string): string[] {
  return sketchBlocksAt(text).map((s) => s.block);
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
