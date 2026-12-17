import { LINK_ATTRIBUTE } from "./original-messages.ts";

/**
 * A page's styles for its saved original (OV2, D135), written anew from the parts they are read as (CSS Syntax, level
 * 3), never passed on as they came: so what a browser reads is what was read here. Nothing in the result names an
 * address a browser would fetch: each becomes a place for a file saved with the page. Brackets always match, and "<"
 * never stands before a letter, "/" or "!", so the text can't end the <style> element it is put in.
 */

/** A place for a picture or font saved with the page. */
export interface FileUse {
  /** Its address; "" when it is left out. */
  file: string;
  kind: "image" | "font";
  /** The part of an SVG file that is meant ("#icon"), or "". */
  part: string;
  /** "src": a whole `src` attribute, left out without its file. "css": a `url()`, which then shows nothing. */
  as: "src" | "css";
}
/** A place for another style sheet, and the rules it goes inside ("@media print"), from the outside in. */
export interface SheetUse {
  sheet: string;
  within: string[];
}
export type CssPiece = string | FileUse | SheetUse;

/** A `url()` that shows nothing and asks for nothing. (An empty one can mean the page itself.) */
export const NO_FILE = "url(data:,)";

const MAX_ADDRESS = 4000;

/** An address in the page as it is fetched: absolute and http(s), or a `data:` URL; null for any other. */
export function fileAddress(address: string, base: string): { file: string; part: string } | null {
  if (/^\s*data:/i.test(address)) return { file: address.trim(), part: "" };
  if (!address.trim() || address.length > MAX_ADDRESS || !URL.canParse(address, base)) return null;
  const url = new URL(address, base);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const part = /^#[\w-]+$/.test(url.hash) ? url.hash : "";
  url.hash = "";
  return { file: url.href, part };
}

const SPACE = /[ \t\n\r\f]+/y;
const NAME_PART = /[-\w\u0080-\uffff]+/y;
const ESCAPE = /\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|([^\n\r\f]))/uy;
const CLOSER: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Functions in which a string is an address too. */
const PICTURE_FUNCTION = /^(-webkit-)?(image-set|image|cross-fade)$/;
/** Functions that bring in a value from elsewhere: inside a picture function, it could be an address. */
const VALUE_FUNCTION = /^(var|attr|env|if|inherit|--.*)$/;
/** Blurs one over the other take a browser many seconds. Without it, nothing becomes harder to read. */
const SLOW_FUNCTION = "blur";
/** The app's own marks on a page: its styles can't ask for them. */
const OWN_NAME = /^data-om-/;
/**
 * Rules inside each other multiply, and browsers try every combination: "& &" twelve deep stops Safari's engine. So the
 * selectors of each are multiplied with those around it, and how often one selector names the rule it is in. Chrome's
 * stands still for rules thirty deep, whatever they say; people write them three deep.
 */
const MAX_RULE_DEPTH = 10;
const MAX_NESTED_SELECTORS = 5000;
const MAX_NESTED_NAMES = 100;

/** At-rules left out whole. */
const DROPPED_RULE = /^(charset|namespace|(-moz-)?document)$/;
/** A function no browser knows: the declaration it is in is dropped. */
const UNKNOWN_FUNCTION = "-om-unknown";

const hexEscape = (char: string) => `\\${char.codePointAt(0)!.toString(16)} `;
const quoted = (text: string) => `"${text.replace(/["\\<\u0000-\u001f\u007f]/g, hexEscape)}"`;

function unescaped(hex: string | undefined, char: string | undefined): string {
  if (hex === undefined) return char ?? "";
  const code = Number.parseInt(hex, 16);
  const invalid = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff);
  return invalid ? "\ufffd" : String.fromCodePoint(code);
}

interface Open {
  close: string;
  /** The function's name; "" for a plain bracket. */
  name: string;
  /** In a picture function, at any depth. */
  picture: boolean;
  /** The files an @font-face names, when this is its block. */
  fonts: FileUse[] | null;
  nesting: Nesting;
}
/** What a rule in a block stands for, with the rules around it. */
interface Nesting {
  depth: number;
  selectors: number;
  names: number;
}
const NOT_NESTED: Nesting = { depth: 0, selectors: 0, names: 0 };

export interface CssOptions {
  /** Leave out what names a part of the page itself: "url(#a)". */
  withoutParts?: boolean;
  /** Called now and then while reading; it throws to stop it. */
  check?: () => void;
}
/** The styles would take a browser too long. */
export class CssTooTangled extends Error {}

class CssReader {
  private readonly css: string;
  private readonly base: string;
  private readonly pieces: CssPiece[] = [];
  /** Where reading is. */
  private at = 0;
  /** What was written since the last piece. */
  private text = "";
  private readonly open: Open[] = [];
  private fontFaceNext = false;
  private importsAllowed = true;

  private readonly options: CssOptions;
  /** Reading what is left of an @import, where no other rule can start. */
  private readonly inImport: boolean;
  /** Of the rule being read: how often a selector names the rule it is in (this one, and the most so far), how many it has, whether it is an at-rule. */
  private names = 0;
  private mostNames = 1;
  private selectors = 1;
  private inAtRule = false;

  constructor(css: string, base: string, options: CssOptions, inImport = false) {
    this.css = css.replaceAll("\0", "\ufffd");
    this.base = base;
    this.options = options;
    this.inImport = inImport;
  }

  read(): CssPiece[] {
    for (let parts = 1; this.at < this.css.length; parts++) {
      this.next();
      if (parts % 4096 === 0) this.options.check?.();
    }
    while (this.open.length > 0) this.close();
    this.endText();
    return this.pieces;
  }

  private endText(): void {
    if (this.text) this.pieces.push(this.text);
    this.text = "";
  }

  private place(piece: FileUse | SheetUse): void {
    this.endText();
    this.pieces.push(piece);
  }

  private match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.css);
    if (found) this.at = pattern.lastIndex;
    return found;
  }

  private next(): void {
    const char = this.css[this.at]!;
    if (this.match(SPACE)) this.text += " ";
    else if (this.css.startsWith("/*", this.at)) this.comment();
    else if (char === '"' || char === "'") this.string();
    else if (this.open.length === 0 && this.css.startsWith("<!--", this.at)) this.at += 4;
    else if (this.open.length === 0 && this.css.startsWith("-->", this.at)) this.at += 3;
    else if (char === "@") this.atRule();
    else if (char === "(" || char === "[" || char === "{") this.openBracket(char);
    else if (char === ")" || char === "]" || char === "}") this.closeBracket(char);
    else this.nameOrCharacter(char);
  }

  private comment(): void {
    const end = this.css.indexOf("*/", this.at + 2);
    this.at = end < 0 ? this.css.length : end + 2;
    // Something stays in its place: without it, the names on either side would become one.
    this.text += "/**/";
  }

  /** A string's text, from its opening quote; null when its line ends before it does, which makes it no string. */
  private stringText(): string | null {
    const quote = this.css[this.at++]!;
    let text = "";
    while (this.at < this.css.length) {
      const char = this.css[this.at]!;
      if (char === quote) {
        this.at++;
        return text;
      }
      if (char === "\n" || char === "\r" || char === "\f") return null;
      if (char !== "\\") {
        text += char;
        this.at++;
        continue;
      }
      const escape = this.match(ESCAPE);
      if (escape) text += unescaped(escape[1], escape[2]);
      // After a backslash, a string goes on in the next line.
      else this.at += this.css.startsWith("\r\n", this.at + 1) ? 3 : 2;
    }
    return text;
  }

  private string(): void {
    const text = this.stringText();
    if (text === null) return;
    const inside = this.open.at(-1);
    if (inside?.picture && inside.name !== "type") this.file(text);
    else this.text += quoted(text);
  }

  /** The name that starts here, as it is meant (in small letters) and as it is written; both "" when none does. */
  private name(): { name: string; written: string } {
    let name = "";
    let written = "";
    for (;;) {
      const plain = this.match(NAME_PART);
      if (plain) {
        name += plain[0];
        written += plain[0];
        continue;
      }
      const escape = this.match(ESCAPE);
      if (!escape) break;
      const char = unescaped(escape[1], escape[2]);
      name += char;
      written += hexEscape(char);
    }
    name = name.toLowerCase();
    return OWN_NAME.test(name) ? { name: "om-unknown", written: "om-unknown" } : { name, written };
  }

  private nameOrCharacter(char: string): void {
    const start = this.at;
    const { name, written } = this.name();
    if (!written) this.character(char);
    else if (this.css[this.at] === "(") this.functionCall(name, written);
    else this.text += this.isLinkSelector(name, start) ? `is([${LINK_ATTRIBUTE}],[href])` : written;
  }

  private character(char: string): void {
    this.at++;
    // A backslash that gets here escapes nothing.
    if (char === "\\") return;
    this.text += char;
    if (char === "<" && this.css[this.at] !== "=") this.text += " ";
    if (char === "&") this.mostNames = Math.max(this.mostNames, ++this.names);
    if (char === ",") this.nextSelector();
    if (char === ";") this.ruleStarts();
  }

  /** What comes next isn't part of the rule before. */
  private ruleStarts(): void {
    this.fontFaceNext = false;
    this.names = 0;
    this.mostNames = 1;
    this.selectors = 1;
    this.inAtRule = false;
  }

  private nextSelector(): void {
    this.selectors++;
    // In brackets, as in ":is(&, a) &", it is still the same one.
    if (this.open.at(-1)?.close !== ")") this.names = 0;
  }

  /** ":link" in a selector: the page's links have lost the address that makes them one. */
  private isLinkSelector(name: string, start: number): boolean {
    if (name !== "link" && name !== "any-link") return false;
    const isPseudoClass = this.css[start - 1] === ":" && this.css[start - 2] !== ":";
    return isPseudoClass && /[\s,{:.>+~)[]/.test(this.css[this.at] ?? "");
  }

  private functionCall(name: string, written: string): void {
    this.at++;
    if (name === "url" || name === "src") {
      this.urlFunction(name);
      return;
    }
    const inPicture = this.open.at(-1)?.picture ?? false;
    const isUnknown = name === SLOW_FUNCTION || (inPicture && VALUE_FUNCTION.test(name));
    this.openFunction(name, isUnknown ? UNKNOWN_FUNCTION : written);
  }

  private openFunction(name: string, written: string): void {
    const around = this.open.at(-1);
    this.text += `${written}(`;
    this.open.push({ close: ")", name, picture: (around?.picture ?? false) || PICTURE_FUNCTION.test(name), fonts: null, nesting: around?.nesting ?? NOT_NESTED });
  }

  private openBracket(char: string): void {
    this.at++;
    this.text += char;
    const around = this.open.at(-1);
    const isBlock = char === "{";
    const fonts = isBlock && this.fontFaceNext ? [] : null;
    const outer = around?.nesting ?? NOT_NESTED;
    const nesting = isBlock ? this.nestingInside(outer) : outer;
    this.open.push({ close: CLOSER[char]!, name: "", picture: around?.picture ?? false, fonts, nesting });
    if (!isBlock) return;
    this.importsAllowed = false;
    this.ruleStarts();
  }

  /** For the block starting here. An at-rule adds nothing; nor does the outermost rule. */
  private nestingInside(around: Nesting): Nesting {
    if (this.inAtRule) return around;
    if (around.depth === 0) return { depth: 1, selectors: 1, names: 1 };
    const nesting = { depth: around.depth + 1, selectors: around.selectors * this.selectors, names: around.names * this.mostNames };
    if (nesting.depth > MAX_RULE_DEPTH || nesting.selectors > MAX_NESTED_SELECTORS || nesting.names > MAX_NESTED_NAMES) throw new CssTooTangled();
    return nesting;
  }

  /** A bracket that closes nothing is left out. */
  private closeBracket(char: string): void {
    this.at++;
    if (this.open.at(-1)?.close === char) this.close();
  }

  private close(): void {
    const { close, fonts } = this.open.pop()!;
    this.text += close;
    if (close === "}") this.ruleStarts();
    if (fonts) keepOneFont(fonts);
  }

  private urlFunction(name: "url" | "src"): void {
    this.match(SPACE);
    const char = this.css[this.at];
    const isQuoted = char === '"' || char === "'";
    if (!isQuoted && name === "url") {
      this.file(this.bareAddress());
      return;
    }
    // `src()` can take a value from elsewhere instead of a string.
    const address = isQuoted ? this.stringText() : null;
    this.match(SPACE);
    if (address !== null && this.css[this.at] === ")") {
      this.at++;
      this.file(address);
    } else this.openFunction("", UNKNOWN_FUNCTION);
  }

  /** The address in a `url(…)` without quotes, or "" when it isn't a valid one. */
  private bareAddress(): string {
    let address = "";
    while (this.at < this.css.length && this.css[this.at] !== ")") {
      const escape = this.match(ESCAPE);
      address += escape ? unescaped(escape[1], escape[2]) : this.css[this.at++]!;
    }
    this.at++;
    address = address.replace(/[ \t\n\r\f]+$/, "");
    return /["'(\\\s\u0001-\u001f\u007f]/.test(address) ? "" : address;
  }

  private file(address: string): void {
    // A part of this same page: an SVG filter or gradient, say.
    if (/^#[\w:.-]+$/.test(address)) {
      this.text += this.options.withoutParts ? NO_FILE : `url(${address})`;
      return;
    }
    const found = fileAddress(address, this.base);
    if (!found) {
      this.text += NO_FILE;
      return;
    }
    const fonts = this.open.at(-1)?.fonts;
    const use: FileUse = { ...found, kind: fonts ? "font" : "image", as: "css" };
    fonts?.push(use);
    this.place(use);
  }

  private atRule(): void {
    this.at++;
    const { name, written } = this.name();
    if (this.inImport) return;
    if (name === "import") this.importRule();
    else if (DROPPED_RULE.test(name)) this.at = this.endOfRule();
    else {
      this.text += `@${written}`;
      this.fontFaceNext = name === "font-face";
      this.inAtRule = true;
    }
  }

  /** What is left of an @import, read by itself. */
  private restOfImport(): CssPiece[] {
    const start = this.at;
    this.at = this.endOfRule();
    return new CssReader(this.css.slice(start, this.at), this.base, this.options, true).read();
  }

  /** Where the rule that starts here ends: after its ";" or its block, or before the "}" of the block it is in. */
  private endOfRule(): number {
    let depth = 0;
    let quote = "";
    for (let i = this.at; i < this.css.length; i++) {
      const char = this.css[i]!;
      if (char === "\\") i++;
      else if (quote) quote = char === quote || char === "\n" ? "" : quote;
      else if (char === '"' || char === "'") quote = char;
      else if (char === ";" && depth === 0) return i + 1;
      else if (char === "{" || char === "(") depth++;
      else if (char === ")") depth = Math.max(0, depth - 1);
      else if (char === "}") {
        if (depth === 0) return i;
        depth--;
        if (depth === 0) return i + 1;
      }
    }
    return this.css.length;
  }

  private importRule(): void {
    // Imports count only before a sheet's first rule.
    const allowed = this.importsAllowed && this.open.length === 0;
    this.match(SPACE);
    const start = this.css[this.at];
    // `@import "address" …` is the same as `@import url("address") …`.
    const address = start === '"' || start === "'" ? this.stringText() : null;
    const rest = this.restOfImport();
    const named = rest.find((p) => typeof p === "object" && "file" in p);
    const sheet = address === null ? named?.file : fileAddress(address, this.base)?.file;
    const conditions = rest.filter((p) => typeof p === "string").join("").replace(/[{};]|\/\*\*\//g, " ").trim();
    if (allowed && sheet) this.place({ sheet, within: importConditions(conditions) });
  }
}

/** Of a font's files one is kept: a browser needs no more, and woff2 is the smallest. */
function keepOneFont(fonts: FileUse[]): void {
  const kept = fonts.find((f) => /woff2/i.test(f.file)) ?? fonts.find((f) => /woff|^data:/i.test(f.file)) ?? fonts.find((f) => !/\.eot/i.test(f.file));
  for (const font of fonts) if (font !== kept) font.file = "";
}

/** What follows the address in an @import, as the rules its sheet goes inside: `layer(a) supports(b) screen`. */
function importConditions(text: string): string[] {
  const within: string[] = [];
  let rest = text;
  const layer = /^layer(?:\(([^()]*)\)|(?![\w(-]))/i.exec(rest);
  if (layer) {
    within.push(`@layer ${layer[1] ?? ""}`);
    rest = rest.slice(layer[0].length).trim();
  }
  const supports = /^supports(\((?:[^()]|\([^()]*\))*\))/i.exec(rest);
  if (supports) {
    within.push(`@supports ${supports[1]}`);
    rest = rest.slice(supports[0].length).trim();
  }
  if (rest) within.push(`@media ${rest}`);
  return within;
}

/** Reads a style sheet, or an element's own style. `base` is what its addresses are relative to. Throws `CssTooTangled`. */
export const readCss = (css: string, base: string, options: CssOptions = {}): CssPiece[] => new CssReader(css, base, options).read();
