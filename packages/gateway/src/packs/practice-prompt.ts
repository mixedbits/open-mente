import type { PromptPair } from "../models/chosen-prompt.ts";
import type { PromptOverrides } from "../prompts/overrides.ts";
import { sourceTextsFor } from "../library/library.ts";
import type { Store } from "../state/store.ts";
import { practicePrompt } from "./generate.ts";
import { ownCount, packFor } from "./registry.ts";
import type { BaseItem } from "./types.ts";

/** How many problems "5 more problems" asks for. */
export const MORE_PROBLEMS = 5;

/**
 * The problem writer's prompt that **5 more problems** would send now for a concept (PX4), at a difficulty, made
 * without calling a model, with the practice prompt in use (`overrides`, PX5): what **Edit…** starts from. Null when
 * its pack gathers its material first (art).
 */
export function freshPracticePrompt(store: Store, conceptId: string, difficulty: number, overrides: PromptOverrides | undefined): PromptPair | null {
  const { goal, concept } = store.conceptWithGoal(conceptId);
  const pack = packFor(concept, goal.id);
  if (!pack) return null;
  const avoid = store.items(concept.id).map((r) => String((r.body as BaseItem).prompt ?? ""));
  return practicePrompt(pack, { goal, sourceTexts: sourceTextsFor(store, concept.id) }, { use: "practice", concept, count: ownCount(concept, goal.id, MORE_PROBLEMS), difficulty, avoid }, overrides);
}
