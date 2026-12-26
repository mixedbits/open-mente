import hljs from "highlight.js/lib/common";

/** Whether code can be colored: guessing the language would color plain text and output too. */
export const isLanguage = (name: string): boolean => hljs.getLanguage(name) !== undefined;

/** Code with its words colored, in a language that is known (`isLanguage`). */
export function Code({ code, lang }: { code: string; lang: string }) {
  // What it gives back is the code, escaped, in spans of its own.
  return <code dangerouslySetInnerHTML={{ __html: hljs.highlight(code, { language: lang, ignoreIllegals: true }).value }} />;
}
