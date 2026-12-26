import hljs from "highlight.js/lib/common";

/** Code with its words colored, for a language that is known: guessing it colors plain text and output too. */
export function Code({ code, lang }: { code: string; lang: string }) {
  if (!hljs.getLanguage(lang)) return <code>{code}</code>;
  // What it gives back is the code, escaped, in spans of its own.
  return <code dangerouslySetInnerHTML={{ __html: hljs.highlight(code, { language: lang, ignoreIllegals: true }).value }} />;
}
