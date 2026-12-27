import type { Colors } from "./theme.ts";

const TOKEN = /(?<comment>#.*)|(?<string>"[^"]*")|(?<number>\b\d+\b)|(?<word>\b(?:def|for|in|while|if|else|return|break|and|or|not|is|None|True|False|range|len|max|sum|reversed|enumerate)\b)|(?<name>(?<=def )\w+)/g;

/** A line of the Python as the app colors code in a lesson. */
export function highlighted(line: string): Node[] {
  const parts: Node[] = [];
  let at = 0;
  for (const match of line.matchAll(TOKEN)) {
    const kind = Object.entries(match.groups!).find(([, found]) => found !== undefined)![0];
    parts.push(document.createTextNode(line.slice(at, match.index)), Object.assign(document.createElement("span"), { className: `py-${kind}`, textContent: match[0] }));
    at = match.index + match[0].length;
  }
  return [...parts, document.createTextNode(line.slice(at) || (at ? "" : " "))];
}
export const codeStyle = (c: Colors) => `.py-word{color:${c.word}}.py-name{color:${c.name}}.py-string{color:${c.string}}.py-number{color:${c.number}}.py-comment{color:${c.muted};font-style:italic}`;
