import { Lexer, type Token, type Tokens } from "marked";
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

/** A line's text and styles from its Markdown tokens. White space is made single, as in all of a copy's text. */
function inlineOf(tokens: Token[]): Styled {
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
    for (const t of list) {
      if (t.type === "strong") within("bold", () => go(t.tokens ?? []));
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

/** One line of Markdown: its words and styles. */
export const readInline = (markdown: string): Styled => inlineOf(Lexer.lexInline(withoutInvisible(markdown)));

const setIn = (t: Token) => t.type === "code" && (t as Tokens.Code).codeBlockStyle === "indented";

/** Markdown as a copy's blocks. With no blank line anywhere, each line is a paragraph, as in text copied from a page. */
export function readMarkdown(markdown: string): Block[] {
  const source = withoutInvisible(markdown.replace(/\r\n?/g, "\n")).replace(/^\n+|\s+$/g, "");
  const byLine = !/\n[ \t]*\n/.test(source);
  const out: Block[] = [];
  const push = (block: Omit<Block, "text">, styled: Styled) => styled.text && out.push({ ...block, ...styled } as Block);
  const paragraph = (type: "paragraph" | "quote", text: string, tokens?: Token[]) => {
    if (!byLine && tokens) return void push({ type }, inlineOf(tokens));
    for (const part of byLine ? text.split("\n") : [text]) push({ type }, readInline(part));
  };
  const item = (t: Tokens.ListItem, depth: number, number: number | null) => {
    const [first, ...rest] = t.tokens.filter((x) => x.type !== "space" && x.type !== "checkbox");
    const box = t.task ? (t.checked ? "☑ " : "☐ ") : "";
    const block = { type: "item" as const, ...(depth ? { depth } : {}), ...(number === null ? {} : { number }) };
    const own = first && (first.type === "text" || first.type === "paragraph") ? inlineOf((first as Tokens.Text).tokens ?? [first]) : { text: "" };
    push(block, box ? { text: box + own.text, ...(own.styles ? { styles: sliceStyles(own.styles, 0, own.text.length, box.length) } : {}) } : own);
    walk(own.text ? rest : first ? [first, ...rest] : [], "paragraph", depth + 1);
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
        if (setIn(code)) paragraph(prose, code.text + goesOn);
        else if (code.text.trim()) out.push({ type: "code", text: code.text, ...(code.lang ? { lang: code.lang } : {}) });
      } else if (t.type === "blockquote") walk(t.tokens ?? [], "quote", depth);
      else if (t.type === "list") {
        const list = t as Tokens.List;
        list.items.forEach((x, i) => item(x, depth, list.ordered ? Number(list.start || 0) + i : null));
      } else if (t.type === "table") {
        const table = t as Tokens.Table;
        const row = (cells: Tokens.TableCell[], header: boolean) => cells.map((c): TableCell => ({ ...inlineOf(c.tokens), ...(header ? { header: true as const } : {}) }));
        const header = table.header.some((c) => c.text.trim()) ? [row(table.header, true)] : [];
        const rows = [...header, ...table.rows.map((r) => row(r, false))];
        if (!rows.length) continue;
        const block = { type: "table" as const, text: "", head: header.length, rows };
        out.push({ ...block, text: tableText(block) });
      } else if (t.type !== "space" && t.type !== "hr" && t.type !== "def") paragraph(prose, t.type === "text" || t.type === "paragraph" ? (t as Tokens.Text).text : t.raw, "tokens" in t ? t.tokens : undefined);
    }
  };
  walk(new Lexer().lex(source), "paragraph", 0);
  return out;
}

// ---------- writing Markdown ----------

const MARKS = { bold: "**", italic: "*", strike: "~~" } as const;

/** Text as Markdown, its styles as marks. `escape`: every character Markdown could read as a mark is escaped. */
function inlineMarkdown({ text, styles = [] }: Styled, escape: boolean): string {
  const plain = (t: string) => (escape ? t.replace(/[\\`*_[\]<>~#&!@]/g, "\\$&").replace(/^(\d+)([.)])/, "$1\\$2").replace(/^([-+=])/, "\\$1").replace(/(https?):/gi, "$1\\:").replace(/(www)\./gi, "$1\\.") : t).replace(/\n/g, "<br>");
  const write = (from: number, to: number, list: Style[]): string => {
    const [first, ...rest] = [...list].sort((a, b) => a.from - b.from || b.to - a.to);
    if (!first) return plain(text.slice(from, to));
    const cut = (a: number, b: number) => rest.map((s) => ({ ...s, from: Math.max(s.from, a), to: Math.min(s.to, b) })).filter((s) => s.from < s.to);
    const inner = write(first.from, first.to, cut(first.from, first.to));
    const after = write(first.to, to, cut(first.to, to));
    return `${plain(text.slice(from, first.from))}${marked(first, inner, text.slice(first.from, first.to))}${after}`;
  };
  return write(0, text.length, styles);
}

function marked(style: Style, inner: string, words: string): string {
  if (style.as === "code") {
    const fence = "`".repeat(Math.max(0, ...(words.match(/`+/g) ?? []).map((run) => run.length)) + 1);
    const room = /^`|`$/.test(words) ? " " : "";
    return `${fence}${room}${words}${room}${fence}`;
  }
  if (style.as === "link") return style.href === words ? words : `[${inner}](${/[\s()<>]/.test(style.href!) ? `<${style.href}>` : style.href})`;
  return `${MARKS[style.as]}${inner}${MARKS[style.as]}`;
}

/** The same words with the same styles. */
const sameStyled = (a: Styled, b: Styled) => a.text === b.text && styleKey(a) === styleKey(b);
const styleKey = ({ styles = [] }: Styled) => styles.map((s) => [s.from, s.to, s.as, s.href ?? ""].join(" ")).sort().join("|");

/** The first way of writing it that reads back the same: as plain as it can be, else escaped, else its words without their styles. */
function written(value: Styled, write: (styled: Styled, escape: boolean) => string, reads: (markdown: string) => boolean): string {
  const tries = [write(value, false), write(value, true)];
  return tries.find(reads) ?? write({ text: value.text }, true);
}

const cellMarkdown = (cell: Styled) => written(cell, inlineMarkdown, (md) => sameStyled(readInline(md), cell)).replace(/\|/g, "\\|");

function tableMarkdown(block: Block): string {
  const rows = block.rows!.map((cells) => `| ${cells.map(cellMarkdown).join(" | ")} |`);
  const width = Math.max(...block.rows!.map((cells) => cells.length));
  // Markdown's tables always have one header row: one without starts with an empty one.
  if (!block.head) rows.unshift(`|${"  |".repeat(width)}`);
  rows.splice(1, 0, `|${" --- |".repeat(width)}`);
  return [...(block.caption ? [block.caption, ""] : []), ...rows].join("\n");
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
  const readsBack = (md: string) => {
    const read = readMarkdown(`${start}${md}\n\n.`);
    return read.length === 2 && read[0]!.type === (block.type === "figure" ? "paragraph" : block.type) && sameStyled(read[0]!, block);
  };
  return `${indent}${start}${written(block, inlineMarkdown, readsBack)}`;
}

/** A copy as Markdown, a blank line between its blocks but not between the items of a list. */
export function toMarkdown(blocks: Block[]): string {
  const shown = blocks.filter((b) => b.text);
  // A copy with nothing styled may have been pasted before Markdown was read: its marks are still in its words, so they are left to be read.
  const asWritten = !shown.some((b) => b.styles || b.level || b.lang || b.depth || b.number !== undefined || b.rows);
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
    out += asWritten && b.type === "paragraph" ? b.text : blockMarkdown(b, depth);
  });
  return out;
}
