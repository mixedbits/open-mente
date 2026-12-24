import { readWidget } from "@openmente/plugin-sdk";
import { createFigures } from "figurefactory";
import { poker } from "figurefactory-poker";
import { position } from "./position.ts";

export const BLOCK = "kind: poker.table\nspot: river-call-v1";
const figures = createFigures({ kinds: [poker] });

export function readTable(text: string) {
  if (typeof text !== "string") return false;
  const widget = readWidget(text);
  if (widget?.plugin !== "poker" || widget.kind !== "table") return false;
  const rows = new Map<string, string>();
  for (const row of text.trim().split(/\r?\n/)) {
    if (!row.trim()) continue;
    const field = /^\s*(kind|title|spot)\s*:\s*(\S.*)$/i.exec(row);
    if (!field || rows.has(field[1]!.toLowerCase())) return false;
    rows.set(field[1]!.toLowerCase(), field[2]!.trim());
  }
  return rows.get("spot") === "river-call-v1";
}

export function draw(dark = false) {
  const sequence = figures.renderFigure(position.figure, { maxWidth: 560, theme: dark ? "dark" : "light" });
  if (!sequence.ok || !sequence.timeline) throw Error("Could not render the river table.");
  // The input ends at the decision. Never include an opponent holding or later action.
  const still = figures.renderFigure(position.figure, {
    maxWidth: 560,
    theme: dark ? "dark" : "light",
    step: sequence.timeline.steps.length,
  });
  if (!still.ok) throw Error("Could not render the river position.");
  return still.svg;
}
