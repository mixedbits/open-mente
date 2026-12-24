import { mathPack } from "./math/pack.ts";
import { artPack } from "./art/pack.ts";
import { historyPack } from "./history/pack.ts";
import { programmingPack } from "./programming/pack.ts";
import { sciencePack } from "./science/pack.ts";
import { hasExercises, pluginPack } from "./plugin/pack.ts";
import { skillPack } from "./skill/pack.ts";
import { writingPack } from "./writing/pack.ts";
import type { BaseItem, Pack } from "./types.ts";

/** Packs with practice. The "general" pack gets lessons and checks only. */
const PACKS: Record<string, Pack<BaseItem>> = {
  math: mathPack as unknown as Pack<BaseItem>,
  science: sciencePack as unknown as Pack<BaseItem>,
  programming: programmingPack as unknown as Pack<BaseItem>,
  history: historyPack as unknown as Pack<BaseItem>,
  writing: writingPack as unknown as Pack<BaseItem>,
  "visual-art": artPack as unknown as Pack<BaseItem>,
  skill: skillPack as unknown as Pack<BaseItem>,
};

/** Not a subject: what the plugins set, for concepts of any subject without practice of its own. */
const fromPlugins = pluginPack as unknown as Pack<BaseItem>;

/** The pack an item was made with (items store their pack id). */
export function practicePack(id: string): Pack<BaseItem> | undefined {
  return id === fromPlugins.id ? fromPlugins : PACKS[id];
}

/**
 * The pack a concept practices with: its subject's pack, or for a sub-skill whose subject has no
 * practice ("general"), what a plugin of its goal sets on it (CH3b), or skill tasks graded against a rubric (P3).
 * Without `goalId`, no plugin's: for paper and for standing exams, which can't take an answer on a figure.
 */
export function packFor(concept: { pack: string; kind?: string; title?: string }, goalId?: string): Pack<BaseItem> | undefined {
  const own = PACKS[concept.pack];
  if (own) return own;
  if (goalId && concept.title && hasExercises(concept.title, goalId)) return fromPlugins;
  return concept.kind === "skill" ? PACKS.skill : undefined;
}

export const PRACTICE_PACKS = Object.keys(PACKS);
