import { Fragment, type CSSProperties, type ReactNode } from "react";
import type { SnapshotBlock, TextStyle } from "./api.ts";

const TAGS = { bold: "strong", italic: "em", strike: "s", code: "code" } as const;

/**
 * Part of a text with its styles (MD1), from `from` to `to`: cut wherever one starts or ends, so a highlight can start
 * inside a bold run. A link is the document's own, not the app's: it opens only after the learner has seen where it goes.
 */
export function styledRun(text: string, styles: TextStyle[] | undefined, from: number, to: number, plain: (words: string) => string = (words) => words): ReactNode {
  const on = (styles ?? []).filter((s) => s.from < to && s.to > from);
  if (!on.length) return plain(text.slice(from, to));
  const cuts = [...new Set([from, to, ...on.flatMap((s) => [Math.max(s.from, from), Math.min(s.to, to)])])].sort((a, b) => a - b);
  return cuts.slice(1).map((end, i) => {
    const start = cuts[i]!;
    let out: ReactNode = plain(text.slice(start, end));
    for (const s of on.filter((x) => x.from <= start && x.to >= end)) {
      if (s.as === "link") out = <a href={s.href} target="_blank" rel="noreferrer noopener">{out}</a>;
      else {
        const Tag = TAGS[s.as];
        out = <Tag>{out}</Tag>;
      }
    }
    return <Fragment key={`s${start}`}>{out}</Fragment>;
  });
}

/** A block of text as its kind: a heading of its level (the page's title is the only h1), an item of its list, a quote, code, a paragraph. */
export function BlockText({ block, className, title, children }: { block: SnapshotBlock; className?: string | undefined; title?: string | undefined; children: ReactNode }) {
  const props = { className, title };
  if (block.type === "heading") {
    const Heading = `h${Math.min(6, (block.level ?? 1) + 1)}` as "h2";
    return <Heading {...props}>{children}</Heading>;
  }
  if (block.type === "quote") return <blockquote {...props}>{children}</blockquote>;
  if (block.type === "code") return <pre {...props}>{children}</pre>;
  if (block.type === "item") {
    const place = { "--depth": block.depth ?? 0 } as CSSProperties;
    return <p title={title} className={`reader-item ${className ?? ""}`} style={place} data-number={block.number}>{children}</p>;
  }
  return <p {...props}>{children}</p>;
}
