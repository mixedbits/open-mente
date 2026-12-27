import { mathPack } from "./math/pack.ts";
import { artPack } from "./art/pack.ts";
import { historyPack } from "./history/pack.ts";
import { programmingPack } from "./programming/pack.ts";
import { sciencePack } from "./science/pack.ts";
import { hasExercises, pluginPack } from "./plugin/pack.ts";
import { skillPack } from "./skill/pack.ts";
import { writingPack } from "./writing/pack.ts";
import { generateItems, type GenerateOptions, type Rejection } from "./generate.ts";
import type { BaseItem, Pack, PackContext } from "./types.ts";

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

/** Not a subject: what the plugins set, for concepts whose subject has no practice of its own, and among a programming concept's. */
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

/**
 * The pack a plugin's questions on a concept come from, if a plugin of its goal sets any: alone, or beside the coding
 * problems of a programming concept (ALG5).
 */
export function pluginPackFor(concept: { pack: string; title: string }, goalId: string): Pack<BaseItem> | undefined {
  const own = PACKS[concept.pack];
  return (!own || own === PACKS.programming) && hasExercises(concept.title, goalId) ? fromPlugins : undefined;
}

/** How many of `count` problems the concept's own pack writes, when a plugin sets the others: about two of every three. */
export function ownCount(concept: { pack: string; title: string }, goalId: string, count: number): number {
  return PACKS[concept.pack] && pluginPackFor(concept, goalId) ? count - Math.round(count / 3) : count;
}

/** Problems on a concept, each with the pack it is of and the model that wrote it: its pack's, with a plugin's among them where one sets some. */
export async function makeItems(
  pack: Pack<BaseItem>,
  ctx: PackContext,
  opts: GenerateOptions,
): Promise<{ items: { item: BaseItem; pack: string; model: string | null }[]; rejected: Rejection[]; model: string | null }> {
  const own = opts.types ? opts.count : ownCount(opts.concept, ctx.goal.id, opts.count);
  const { items: set } = own < opts.count ? await generateItems(fromPlugins, ctx, { ...opts, count: opts.count - own }) : { items: [] };
  // What a plugin didn't have, the concept's own pack writes.
  const { items: written, rejected, model } = await generateItems(pack, ctx, { ...opts, count: opts.count - set.length });
  const items = written.map((item) => ({ item, pack: pack.id, model }));
  // A plugin's stand beside the pack's, not in their place: where none could be written, that is what the caller must see.
  if (!items.length) return { items, rejected, model };
  // One of a plugin's, then two of the pack's.
  set.forEach((item, i) => items.splice(3 * i, 0, { item, pack: fromPlugins.id, model: null }));
  return { items, rejected, model };
}

export const PRACTICE_PACKS = Object.keys(PACKS);
