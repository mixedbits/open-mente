import type { Mark } from "./record.ts";
import type { Colors } from "./theme.ts";

export const text = (x: number, y: number, size: number, fill: string, said: string | number, more = "") => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${more}>${said}</text>`;
export const BOX = 34;

/** A place for a value, and the value on a tile of its own (`data-k`), which `motion.ts` moves from where it was. */
export function place(key: string, x: number, y: number, width: number, value: number | string | null, mark: Mark | undefined, c: Colors, height = BOX, bar = 0): string {
  const [fill, edge, tall] = mark === "lit" ? [c.lit, c.litEdge, c.litBar] : mark === "done" ? [c.done, c.doneEdge, c.doneBar] : [c.tile, c.edge, c.bar];
  const isDim = mark === "dim";
  const slot = `<rect data-s="${key}" x="${x + 3}" y="${y + 1}" width="${width - 6}" height="${height - 2}" rx="5" fill="none" stroke="${mark === "lit" ? c.litEdge : c.edge}" stroke-dasharray="2 3"/>`;
  if (value === null) return slot;
  const said = String(value);
  const size = Math.round(Math.min(16, (width - 6) / ((/[A-Zmw]{2}/.test(said) ? 0.9 : 0.62) * said.length)) * 10) / 10;
  return `${slot}<g data-k="${key}">` +
    (bar ? `<rect x="${x + 5}" y="${y - 4 - bar}" width="${width - 10}" height="${bar}" rx="3" fill="${tall}"${isDim ? ' opacity=".45"' : ""}/>` : "") +
    `<rect x="${x + 2}" y="${y}" width="${width - 4}" height="${height}" rx="6" fill="${isDim ? c.stage : fill}" stroke="${edge}" stroke-width="${mark === "lit" ? 2 : 1}"${isDim ? ' stroke-dasharray="2 3"' : ""}/>` +
    `${text(x + width / 2, y + height / 2 + size * 0.36, size, isDim ? c.muted : c.text, said, `text-anchor="middle" font-weight="${isDim ? 400 : 600}"`)}</g>`;
}
