/** A geometry block in Markdown: its fence, on a line of its own, and its statements up to the closing fence. */
export const GEOMETRY_BLOCK = /```geometry[ \t]*\n([\s\S]*?)```/gi;

/** The statements of each geometry block in a text (GM2), as written. */
export function geometryBlocks(text: string): string[] {
  return [...text.matchAll(GEOMETRY_BLOCK)].map((m) => m[1] ?? "");
}
