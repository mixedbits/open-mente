import { Marked, type Token, type Tokens } from "marked";
import { withoutInvisible } from "./hidden.ts";
import type { Block } from "./reader.ts";
import { tableText, type TableCell } from "./tables.ts";

/**
 * Markdown and a copy's blocks (MD1, D197): text pasted into the app is read as Markdown, and a pasted copy is written
 * back as Markdown for the learner to edit. A block's `text` stays plain words, with its bold, italics, code and links
 * beside it as ranges (`styles`): quotes, highlights and bookmarks are matched against the words alone.
 */

export interface Style {
  from: number;
  to: number;
  as: "bold" | "italic" | "strike" | "code" | "link";
  /** A link's address: http, https or mailto. */
  href?: string;
}

/** Text with its styles. */
export interface Styled {
  text: string;
  styles?: Style[];
}

const styledText = (text: string, styles: Style[]): Styled => withStyles<Styled>({ text }, styles);

// ---------- styles kept as text changes ----------

/** The styles of `text` from `from` to `to`, counted from there and moved on by `shift`. */
export function sliceStyles(styles: Style[] | undefined, from: number, to: number, shift = 0): Style[] {
  return (styles ?? [])
    .map((s) => ({ ...s, from: Math.max(s.from, from) - from + shift, to: Math.min(s.to, to) - from + shift }))
    .filter((s) => s.from < s.to);
}

/** A change at a known place in a text: what is from `from` to `to` becomes `length` characters. `cut`: taken out, those characters being only the space left. */
export interface Edit {
  from: number;
  to: number;
  length: number;
  cut?: boolean;
}

/** A text's styles after changes at known places, in order: each stays on its own words, and one around a change stays around it. */
export function editedStyles(styles: Style[] | undefined, edits: Edit[]): Style[] {
  return (styles ?? []).flatMap((s) => {
    let { from, to } = s;
    let moved = 0;
    for (const e of edits) {
      if (e.from >= s.to) break;
      const shift = e.length - (e.to - e.from);
      const around = e.cut ? s.from < e.from && s.to > e.to : s.from <= e.from && s.to >= e.to;
      if (e.to <= s.from) from += shift;
      else if (!around && e.from <= s.from) from = e.from + moved + e.length;
      if (s.to >= e.to && (around || s.to > e.to)) to += shift;
      else to = e.from + moved;
      moved += shift;
    }
    return from < to ? [{ ...s, from, to }] : [];
  });
}

/** A text's styles once it reads `after`: what is the same at its start and its end keeps its own; what changed between has none. */
export function movedStyles(before: Styled, after: string): Style[] {
  const most = Math.min(before.text.length, after.length);
  let start = 0;
  while (start < most && before.text[start] === after[start]) start++;
  let end = 0;
  while (end < most - start && before.text[before.text.length - 1 - end] === after[after.length - 1 - end]) end++;
  const tail = before.text.length - end;
  const left = sliceStyles(before.styles, 0, start);
  const right = sliceStyles(before.styles, tail, before.text.length, after.length - end);
  // One run cut by the change is one run again.
  for (const r of right) {
    const l = left.find((s) => s.as === r.as && s.href === r.href && s.to === start && (before.styles ?? []).some((s0) => s0.as === r.as && s0.from < start && s0.to > tail));
    if (l) l.to = r.to;
    else left.push(r);
  }
  return left;
}

/** `value` with these styles, or with none: runs of one style that meet are one run. */
export function withStyles<T extends { styles?: Style[] }>(value: T, styles: Style[]): T {
  const { styles: _, ...rest } = value;
  const joined: Style[] = [];
  const lastOf = new Map<string, Style>();
  for (const s of [...styles].sort((a, b) => a.from - b.from || b.to - a.to)) {
    const key = `${s.as} ${s.href ?? ""}`;
    const last = lastOf.get(key);
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else {
      const run = { ...s };
      joined.push(run);
      lastOf.set(key, run);
    }
  }
  return (joined.length ? { ...rest, styles: joined } : rest) as T;
}

// ---------- reading Markdown ----------

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/** A formula as TeX: $…$, $$…$$, \(…\) or \[…\]. What is in it is no Markdown. */
const MATH = /\$\$[^$]+\$\$|\$(?![\s$])(?:\\[^]|[^$\\])+(?<!\s)\$(?!\d)|\\\([^]{1,2000}?\\\)|\\\[[^]{1,2000}?\\\]/g;
/** A word of prose, not of a formula (a command, or in one's braces): "$5 for *one* and US$" is two prices. */
const PROSE_WORD = /(?<![\\{\p{L}])\p{L}{4,}/u;
function isMath(found: string): boolean {
  if (found.startsWith("\\(") || found.startsWith("$$")) return true;
  // Brackets escaped in Markdown ("\[1\]") are brackets.
  if (found.startsWith("\\[")) return /[\\^_=]/.test(found.slice(2, -2));
  return !PROSE_WORD.test(found) && !/^\$\d.*\s\p{L}{2,}\s/su.test(found);
}
const MATH_HERE = new RegExp(`^(?:${MATH.source})`);

/** Markdown with formulas left as they are written. `dollars`: "\\$" stays too, as text that has formulas writes a dollar sign. */
const reader = (dollars: boolean) =>
  new Marked({
    hooks: { emStrongMask: (src: string) => src.replace(MATH, (found) => (isMath(found) ? "a".repeat(found.length) : found)) },
    extensions: [
      {
        name: "math",
        level: "inline",
        start: (src: string) => {
          const at = src.search(/\$|\\[([]/);
          return at < 0 ? undefined : at;
        },
        tokenizer: (src: string) => {
          const found = (dollars && src.startsWith("\\$") ? "\\$" : null) ?? MATH_HERE.exec(src)?.[0];
          return found && (found === "\\$" || isMath(found)) ? { type: "math", raw: found, text: found } : undefined;
        },
      },
    ],
  });
const MARKDOWN = reader(false);
const MARKDOWN_WITH_MATH = reader(true);
const lexed = (source: string): Token[] => MARKDOWN.lexer(source);

/** A line's text and styles from its Markdown tokens. White space is made single, as in all of a copy's text. */
function inlineOf(tokens: Token[], isLiteral: (raw: string) => boolean = () => false): Styled {
  // In pieces, joined once: a long paragraph is read in one pass.
  const pieces: string[] = [];
  let length = 0;
  const styles: Style[] = [];
  const add = (words: string) => {
    if (!words) return;
    pieces.push(words);
    length += words.length;
  };
  const put = (words: string) => {
    const single = words.replace(/\s+/g, " ");
    const last = pieces.at(-1)?.at(-1);
    add(last === undefined || last === " " || last === "\n" ? single.trimStart() : single);
  };
  const within = (as: Style["as"], inner: () => void, href?: string) => {
    const from = length;
    const first = pieces.length;
    inner();
    // A run doesn't start or end with a space.
    const run = pieces.slice(first).join("");
    const start = from + (run.length - run.trimStart().length);
    const end = from + run.trimEnd().length;
    if (start < end) styles.push({ from: start, to: end, as, ...(href ? { href } : {}) });
  };
  const go = (list: Token[]) => {
    for (const [i, t] of list.entries()) {
      // Marks inside a word are a product's or a name's, not emphasis: "2*3*4".
      const inWord = t.type === "em" && WORD_END.test(pieces.at(-1) ?? "") && WORD_START.test(list[i + 1]?.raw ?? "");
      if (inWord || (t.type !== "text" && isLiteral(t.raw))) put(t.raw);
      else if (t.type === "strong") within("bold", () => go(t.tokens ?? []));
      else if (t.type === "em") within("italic", () => go(t.tokens ?? []));
      else if (t.type === "del") within("strike", () => go(t.tokens ?? []));
      else if (t.type === "codespan") within("code", () => put((t as Tokens.Codespan).text));
      else if (t.type === "link" || t.type === "image") {
        // A picture is never loaded from the web: it reads as a link to it.
        const { href, text: said } = t as Tokens.Link;
        const words = () => (t.type === "link" ? go(t.tokens ?? []) : put(said || href));
        if (SAFE_LINK.test(href)) within("link", words, href);
        else words();
      } else if (t.type === "br" || (t.type === "html" && /^<br\s*\/?>$/i.test(t.raw))) add("\n");
      else if ("tokens" in t && t.tokens?.length) go(t.tokens);
      else put((t as Tokens.Text).text ?? t.raw);
    }
  };
  go(tokens);
  const text = pieces.join("").trimEnd();
  return styledText(text, sliceStyles(styles, 0, text.length));
}

const WORD_END = /[\p{L}\p{N}]$/u;
const WORD_START = /^[\p{L}\p{N}]/u;

/**
 * One line of Markdown: its words and styles. For a change to a block that reads `had`: marks that are words there stay
 * words, as a name like __init__ does; `math`: the block has formulas.
 */
export function readInline(markdown: string, change?: { had: string; math?: boolean | undefined }): Styled {
  const text = withoutInvisible(markdown);
  const { Lexer, defaults } = change?.math ? MARKDOWN_WITH_MATH : MARKDOWN;
  const isLiteral = change && ((raw: string) => /[*_~`]/.test(raw) && (change.had.includes(raw) || /^__\w+__$/.test(raw)));
  return orPlain(() => inlineOf(Lexer.lexInline(text, defaults), isLiteral), () => ({ text }));
}

/** What `read` makes of a text, or, for one nested deeper than it can be read, `plain`. */
function orPlain<T>(read: () => T, plain: () => T): T {
  try {
    return read();
  } catch (err) {
    if (err instanceof RangeError) return plain();
    throw err;
  }
}

/** Paragraphs set in from the margin, as one token has them. */
const PARAGRAPH_BREAK = /\n[ \t]*\n/;

const setIn = (t: Token) => t.type === "code" && (t as Tokens.Code).codeBlockStyle === "indented";

/** Markdown as a copy's blocks. With no blank line anywhere, each line is a paragraph, as in text copied from a page. */
export function readMarkdown(markdown: string): Block[] {
  const source = withoutInvisible(markdown.replace(/\r\n?/g, "\n")).replace(/^\n+|\s+$/g, "");
  return orPlain(() => blocksOf(source), () => source.split(/\n+/).filter((line) => line.trim()).map((line) => ({ type: "paragraph", text: line.trim() })));
}

function blocksOf(source: string): Block[] {
  const byLine = !PARAGRAPH_BREAK.test(source);
  const out: Block[] = [];
  const push = (block: Omit<Block, "text">, styled: Styled) => styled.text && out.push({ ...block, ...styled } as Block);
  const paragraph = (type: "paragraph" | "quote", text: string, tokens?: Token[]) => {
    if (!byLine && tokens) return void push({ type }, inlineOf(tokens));
    for (const part of byLine ? text.split("\n") : [text]) push({ type }, readInline(part));
  };
  const item = (t: Tokens.ListItem, depth: number) => {
    const [first, ...rest] = t.tokens.filter((x) => x.type !== "space" && x.type !== "checkbox");
    // A number or a dash with nothing after it (a page's number, say) is no list.
    if (!first) return void paragraph("paragraph", t.raw.trim());
    // Each its own number, as written: a list of years or of chosen references doesn't count up by one.
    const number = /^\s*(\d+)[.)]/.exec(t.raw)?.[1];
    const box = t.task ? (t.checked ? "☑ " : "☐ ") : "";
    const block = { type: "item" as const, ...(depth ? { depth } : {}), ...(number === undefined ? {} : { number: Number(number) }) };
    const own = first.type === "text" || first.type === "paragraph" ? inlineOf(((first as Tokens.Text).tokens ?? [first]).filter((x) => x.type !== "checkbox")) : { text: "" };
    push(block, box ? { text: box + own.text, ...(own.styles ? { styles: sliceStyles(own.styles, 0, own.text.length, box.length) } : {}) } : own);
    walk(own.text ? rest : [first, ...rest], "paragraph", depth + 1);
  };
  const walk = (tokens: Token[], prose: "paragraph" | "quote", depth: number) => {
    for (const [i, t] of tokens.entries()) {
      const before = tokens[i - 1];
      if (before && t.type === "paragraph" && setIn(before) && !/\n\s*\n$/.test(before.raw)) continue; // read with it
      if (t.type === "heading") push({ type: "heading", level: (t as Tokens.Heading).depth }, inlineOf(t.tokens ?? []));
      else if (t.type === "code") {
        const code = t as Tokens.Code;
        // Text set in from the margin is a paragraph's first line far more often than code: only a fence makes code.
        const next = tokens[i + 1];
        const goesOn = next?.type === "paragraph" && !/\n\s*\n$/.test(code.raw) ? `\n${(next as Tokens.Paragraph).text}` : "";
        if (setIn(code)) for (const part of (code.text.trimEnd() + goesOn).split(PARAGRAPH_BREAK)) paragraph(prose, part);
        else if (code.text.trim()) out.push({ type: "code", text: code.text.replace(/\n+$/, ""), ...(code.lang ? { lang: code.lang } : {}) });
      } else if (t.type === "blockquote") walk(t.tokens ?? [], "quote", depth);
      else if (t.type === "list") {
        for (const x of (t as Tokens.List).items) item(x, depth);
      } else if (t.type === "table") {
        const table = wideEnough(t as Tokens.Table);
        const row = (cells: Tokens.TableCell[], header: boolean) => cells.map((c): TableCell => ({ ...inlineOf(c.tokens), ...(header ? { header: true as const } : {}) }));
        const header = table.header.some((c) => c.text.trim()) ? [row(table.header, true)] : [];
        const rows = [...header, ...table.rows.map((r) => row(r, false))];
        if (!rows.length) continue;
        const block = { type: "table" as const, text: "", head: header.length, rows };
        out.push({ ...block, text: tableText(block) });
      } else if (t.type === "def") {
        // A link's address, set apart: with its link. One nothing links to is text.
        const { tag, href, raw } = t as Tokens.Def;
        if (!SAFE_LINK.test(href) || !cited.has(tag)) out.push({ type: "paragraph", text: raw.trim() });
      } else if (t.type !== "space" && t.type !== "hr") paragraph(prose, t.type === "text" || t.type === "paragraph" ? (t as Tokens.Text).text : t.raw, "tokens" in t ? t.tokens : undefined);
    }
  };
  // The [labels] in the text that aren't an address's own.
  const cited = new Set([...source.matchAll(/\[([^[\]]{1,999})\](?!:)/g)].map((m) => m[1]!.toLowerCase().replace(/\s+/g, " ")));
  walk(lexed(source), "paragraph", 0);
  return out;
}

/** A table with a column for every cell: Markdown drops a row's cells past the header's. */
function wideEnough(table: Tokens.Table): Tokens.Table {
  const lines = table.raw.trim().split("\n");
  const cells = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).length;
  const more = Math.max(...lines.slice(2).map(cells), 0) - table.header.length;
  if (more <= 0) return table;
  const widened = (line: string, cell: string) => `${line.trim().replace(/(?<!\\)\|$/, "")}|${cell.repeat(more)}`;
  const [again] = lexed([widened(lines[0]!, "  |"), widened(lines[1]!, " --- |"), ...lines.slice(2)].join("\n"));
  return again?.type === "table" ? (again as Tokens.Table) : table;
}

// ---------- writing Markdown ----------

const MARKS = { bold: "**", italic: "*", strike: "~~" } as const;

/** Every character Markdown could read as a mark, escaped; formulas as they are. ("]" alone is no mark, and "\\]" would end a formula.) */
const escaped = (words: string) =>
  words
    .split(new RegExp(`(${MATH.source})`))
    .map((part, i) => (i % 2 && isMath(part) ? part : part.replace(/[\\`*_[<>~#&!@$]/g, "\\$&").replace(/(https?):/gi, "$1\\:").replace(/(www)\./gi, "$1\\.")))
    .join("")
    .replace(/^(\d+)([.)])/, "$1\\$2")
    .replace(/^([-+=])/, "\\$1");

/** Which of two styles on the same words is outside the other: code holds no marks, and a bare address is its own link. */
const INSIDE = { bold: 0, italic: 0, strike: 0, link: 1, code: 2 } as const;
const inOrder = (a: Style, b: Style) => a.from - b.from || b.to - a.to || INSIDE[a.as] - INSIDE[b.as];

/** Styles as marks can hold them: each wholly inside another or apart from it, one that crosses another's end cut there. None starts or ends with a space. */
function nested(text: string, styles: Style[]): Style[] {
  const waiting = [...styles].sort(inOrder).reverse();
  const out: Style[] = [];
  const open: Style[] = [];
  while (waiting.length) {
    const s = { ...waiting.pop()! };
    while (s.from < s.to && /\s/.test(text[s.from]!)) s.from++;
    while (s.from < s.to && /\s/.test(text[s.to - 1]!)) s.to--;
    if (s.from >= s.to) continue;
    while (open.length && open.at(-1)!.to <= s.from) open.pop();
    const around = open.at(-1);
    if (around && s.to > around.to) {
      const rest = { ...s, from: around.to };
      let at = waiting.length;
      while (at > 0 && inOrder(waiting[at - 1]!, rest) < 0) at--;
      waiting.splice(at, 0, rest);
      s.to = around.to;
    }
    out.push(s);
    open.push(s);
  }
  return out.sort(inOrder);
}

/** Text as Markdown, its styles as marks. `escape`: every character Markdown could read as a mark is escaped. */
function inlineMarkdown({ text, styles = [] }: Styled, escape: boolean): string {
  const plain = (words: string) => (escape ? escaped(words) : words).replace(/\n/g, "<br>");
  const out: string[] = [];
  const open: Style[] = [];
  let at = 0;
  const upTo = (to: number) => {
    if (to > at) out.push(plain(text.slice(at, to)));
    at = Math.max(at, to);
  };
  const closeUpTo = (to: number) => {
    while (open.length && open.at(-1)!.to <= to) {
      const s = open.pop()!;
      upTo(s.to);
      out.push(s.as === "link" ? `](${/[\s()<>]/.test(s.href!) ? `<${s.href}>` : s.href})` : MARKS[s.as as keyof typeof MARKS]);
    }
  };
  for (const s of nested(text, styles)) {
    closeUpTo(s.from);
    if (s.from < at) continue; // inside code, or an address
    upTo(s.from);
    const words = text.slice(s.from, s.to);
    if (s.as === "code" || (s.as === "link" && s.href === words)) {
      out.push(s.as === "code" ? codeMarkdown(words) : words);
      at = s.to;
    } else {
      out.push(s.as === "link" ? "[" : MARKS[s.as as keyof typeof MARKS]);
      open.push(s);
    }
  }
  closeUpTo(text.length);
  upTo(text.length);
  return out.join("");
}

function codeMarkdown(words: string): string {
  const fence = "`".repeat(Math.max(0, ...(words.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  const room = /^`|`$/.test(words) ? " " : "";
  return `${fence}${room}${words}${room}${fence}`;
}

const keyOf = (s: Style) => `${s.as} ${s.href ?? ""}`;

/** The styles of `value` that `read` has too, on the same words (a space between two runs of a style aside). */
function stylesKept(value: Styled, read: Styled): Style[] {
  const has = new Map<string, Style[]>();
  for (const s of read.styles ?? []) has.set(keyOf(s), [...(has.get(keyOf(s)) ?? []), s]);
  const next = new Map<string, number>();
  return [...(value.styles ?? [])].sort(inOrder).filter((s) => {
    const runs = has.get(keyOf(s)) ?? [];
    let i = next.get(keyOf(s)) ?? 0;
    while (i < runs.length && runs[i]!.to <= s.from) i++;
    next.set(keyOf(s), i);
    let at = s.from;
    while (at < s.to) {
      if (/\s/.test(value.text[at]!)) at++;
      else if (runs[i] && runs[i]!.from <= at && at < runs[i]!.to) at = runs[i]!.to;
      else if (runs[i] && runs[i]!.to <= at) i++;
      else return false;
    }
    return true;
  });
}

/** Its words are the same, and so is every style: none lost, and none it didn't have. */
const readsSame = (value: Styled, read: Styled | null): boolean =>
  read !== null && read.text === value.text && stylesKept(value, read).length === (value.styles ?? []).length && stylesKept(read, value).length === (read.styles ?? []).length;

/**
 * The first way of writing it that reads back the same: as plain as it can be, else escaped. A style Markdown can't
 * write there (bold inside code) is left out on its own; the others and the words stay.
 */
function written(value: Styled, read: (markdown: string) => Styled | null): string {
  let left = value;
  for (let i = 0; i < 4; i++) {
    for (const escape of [false, true]) {
      const markdown = inlineMarkdown(left, escape);
      if (readsSame(left, read(markdown))) return markdown;
    }
    const back = read(inlineMarkdown(left, true));
    if (back?.text !== value.text) break;
    left = styledText(value.text, stylesKept(left, back));
  }
  return inlineMarkdown({ text: value.text }, true);
}

const cellMarkdown = (cell: Styled) => written(cell, readInline).replace(/\|/g, "\\|");

function tableMarkdown(block: Block): string {
  const rows = block.rows!.map((cells) => `| ${cells.map(cellMarkdown).join(" | ")} |`);
  const width = Math.max(...block.rows!.map((cells) => cells.length));
  // Markdown's tables always have one header row: one without starts with an empty one.
  if (!block.head) rows.unshift(`|${"  |".repeat(width)}`);
  rows.splice(1, 0, `|${" --- |".repeat(width)}`);
  return [...(block.caption ? [blockMarkdown({ type: "paragraph", text: block.caption }, 0), ""] : []), ...rows].join("\n");
}

/** An item's place under the one before it: Markdown can only set it in one step further. */
const depthAfter = (before: Block | undefined, block: Block) => (before?.type === "item" ? Math.min(block.depth ?? 0, (before.depth ?? 0) + 1) : 0);

function blockMarkdown(block: Block, depth: number): string {
  if (block.type === "table" && block.rows) return tableMarkdown(block);
  if (block.type === "code") {
    const fence = "`".repeat(Math.max(2, ...(block.text.match(/`+/g) ?? []).map((run) => run.length)) + 1);
    return `${fence}${block.lang ?? ""}\n${block.text}\n${fence}`;
  }
  const indent = "    ".repeat(depth);
  const start = { heading: `${"#".repeat(block.level ?? 2)} `, quote: "> ", item: block.number === undefined ? "- " : `${block.number}. ` }[block.type as string] ?? "";
  const read = (markdown: string) => {
    // (An address set apart is read by what else the text has: always escaped.)
    if (/^\[[^\]]+\]:/.test(markdown)) return null;
    const [first, ...rest] = readMarkdown(`${start}${markdown}\n\n.`);
    return first && rest.length === 1 && first.type === (block.type === "figure" ? "paragraph" : block.type) ? first : null;
  };
  return `${indent}${start}${written(block, read)}`;
}

/**
 * A copy as Markdown, a blank line between its blocks but not between the items of a list. `asPasted`: it was pasted
 * before Markdown was read, so its marks are still in its words, and are left to be read.
 */
export function toMarkdown(blocks: Block[], asPasted = false): string {
  const shown = blocks.filter((b) => b.text);
  let out = "";
  const depths: number[] = [];
  /** Whether the list open at each depth is numbered. */
  let lists: boolean[] = [];
  shown.forEach((b, i) => {
    const before = shown[i - 1];
    depths.push(b.type === "item" ? depthAfter(before && { ...before, depth: depths[i - 1]! }, b) : 0);
    const depth = depths[i]!;
    const numbered = b.number !== undefined;
    // On the next line when it goes on with a list, or starts one Markdown lets begin there; else after a blank line.
    const goesOn = b.type === "item" && before?.type === "item" && (lists[depth] === undefined ? !numbered || b.number === 1 : lists[depth] === numbered);
    if (before) out += goesOn ? "\n" : "\n\n";
    lists = b.type === "item" ? [...lists.slice(0, depth), numbered] : [];
    out += asPasted && b.type === "paragraph" && !b.styles ? b.text : blockMarkdown(b, depth);
  });
  return out;
}
