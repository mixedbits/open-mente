import type { PluginRequest } from "@openmente/plugin-sdk";
import { cardsOnly, table } from "./table.ts";

function blocks(text: string) {
  const enclosed = [...text.matchAll(/^[ \t]*```interactive[ \t]*\r?\n([\s\S]*?)^[ \t]*```/gm)].map((m) => m[1]!);
  return (enclosed.length ? enclosed : [text]).filter((b) => /^\s*kind\s*:\s*blackjack\.table\s*$/im.test(b)).slice(0, 8);
}
export function answer(request: PluginRequest) {
  try {
    switch (request.method) {
      case "read":
        table(request.text);
        return { block: request.text };
      case "still": {
        const t = table(String((request.description as { block: string }).block));
        return cardsOnly(t, t.frames.length - 1);
      }
      case "check": {
        const notes: string[] = [];
        for (const block of blocks(request.text)) {
          try {
            table(block);
          } catch (error) {
            notes.push("Blackjack. " + (error as Error).message);
          }
        }
        return notes.length ? { ok: false, notes } : { ok: true };
      }
    }
  } catch {
    return null;
  }
  return null;
}
