import { unpack } from "./match.ts";
import { analyse, facts } from "./engine.ts";
import type { PluginRequest } from "@openmente/plugin-sdk";
import { lesson, judge, solves, promptFor } from "./questions.ts";
import { play } from "./rules.ts";
import { draw, describe, blockOf } from "./board.ts";

export function boards(text: string) {
  if (/^\s*kind:\s*go\.board\s*$/im.test(text) && !text.includes("```")) return [text.trim()];
  return [...text.matchAll(/^```interactive[ \t]*\r?\n([\s\S]*?)^```/gm)]
    .map((m) => m[1]!)
    .filter((b) => /^\s*kind:\s*go\.board\s*$/im.test(b))
    .slice(0, 8);
}
export async function answer(request: PluginRequest) {
  try {
    switch (request.method) {
      case "facts": {
        const compact = /Go\[([^\]]+)\]/.exec(request.text)?.[1];
        const block = compact?.replaceAll("|", "\n") ?? boards(request.text).at(-1);
        return block ? facts(lesson(block).game) : null;
      }
      case "tool":
        if (request.name !== "analyse" || typeof request.args.block !== "string") return null;
        try {
          return await facts(lesson(request.args.block).game);
        } catch (e) {
          return { error: (e as Error).message };
        }
      case "ask": {
        const attempt = request.data as { lesson?: unknown; move?: unknown };
        if (typeof attempt?.lesson === "string" && typeof attempt.move === "string") {
          const { game, question } = lesson(attempt.lesson);
          if (!question) return null;
          const after = play(game, attempt.move);
          return question.kind === "best" ? judge(await analyse(game, 64), attempt.move) : solves(after, question);
        }
        const data = request.data as { position?: unknown; level: number };
        if (![8, 24, 64].includes(data?.level)) return null;
        const g = unpack(data.position);
        const lines = await analyse(g, data.level);
        return lines[0]?.move ?? null;
      }
      case "read":
        lesson(request.text);
        return { block: request.text };
      case "still": {
        const { game: g, question } = lesson(String((request.description as { block: string }).block));
        let { svg } = draw(g);
        // Keep a full late-game board within the host's still limit.
        if (svg.length > 58000)
          svg = svg.replace(/<ellipse [^>]*\/>/g, "").replace(/ stroke="[^"]+" stroke-width="0.8"/g, "");
        return {
          svg,
          words: ((question ? promptFor(question) + " " : "") + describe(g) + "\n" + blockOf(g)).slice(0, 1900),
        };
      }
      case "check": {
        const notes: string[] = [];
        for (const b of boards(request.text)) {
          try {
            lesson(b);
          } catch (e) {
            notes.push("Go board. " + (e as Error).message);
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
