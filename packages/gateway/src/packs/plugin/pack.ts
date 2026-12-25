import { z } from "zod";
import { readWidget, WIDGET_CHARS, type Data, type PluginManifest } from "@openmente/plugin-sdk";
import { namedIn, validData } from "../../plugins/host.ts";
import { pluginsHere, pluginsOn, widgetsIn } from "../../plugins/taking-part.ts";
import { pluginIsOff } from "../../plugins/widgets.ts";
import { StateError } from "../../state/errors.ts";
import type { Store } from "../../state/store.ts";
import type { GradeResult, Pack } from "../types.ts";

/**
 * Practice a plugin sets and grades itself (CH3b, D184): a chess puzzle, answered by a move on its board. No model writes
 * it, so none can get it wrong, and it costs nothing. What the plugin said is right stays with the problem, and goes to
 * the plugin alone.
 */

/** The most characters of figures the learner had that a plugin is told of, the latest first: its request holds 64 KB. */
const MOST_AVOIDED = 40_000;

const FigureItemSchema = z.object({
  type: z.literal("figure"),
  plugin: z.string(),
  /** The plugin's name for a person, for when it isn't here any more. */
  pluginName: z.string(),
  kind: z.string(),
  task: z.string(),
  prompt: z.string(),
  key: z.unknown(),
  answer: z.string(),
  solution: z.string(),
  hints: z.array(z.string()),
  difficulty: z.number().int().min(1).max(3),
});
export type FigureItem = z.infer<typeof FigureItemSchema>;

/** Words of a plugin's between the blocks the app writes: they open and close none of their own. */
const words = (most: number) => z.string().trim().min(1).max(most).refine((text) => !text.includes("```"));
export const ExerciseSchema = z.object({
  ask: words(600),
  block: z.string().max(WIDGET_CHARS),
  key: z.unknown().refine((key) => key !== undefined && validData(key)),
  answer: words(200),
  solution: words(3000),
  solved: z.string().max(WIDGET_CHARS).optional(),
  hints: z.array(words(400)).max(4),
  difficulty: z.number().int().min(1).max(3),
});
export const GradeSchema = z.object({ score: z.number().min(0).max(1), feedback: words(1000) });

type Sets = PluginManifest & { exercises: NonNullable<PluginManifest["exercises"]> };

/** The plugin that sets exercises on a concept of a goal, and the topics of its own that the concept's title names. */
function setterFor(title: string, goalId: string): { manifest: Sets; topics: string[] } | undefined {
  // The words first: they are to hand, and whether a plugin is on for the goal is looked up.
  const named = pluginsHere()?.host.list().some(({ exercises }) => exercises && namedIn(exercises.topics, title).length > 0);
  if (!named) return undefined;
  for (const manifest of pluginsOn(goalId)) {
    const topics = manifest.exercises ? namedIn(manifest.exercises.topics, title) : [];
    if (topics.length > 0) return { manifest: manifest as Sets, topics };
  }
  return undefined;
}

/** What plugins asked in a goal, the latest first: its problems, whichever concept they are of, and its lessons' checks. */
function askedIn(store: Store, goalId: string): string[] {
  return store.db.all<{ prompt: string }>(
    `SELECT prompt FROM (
       SELECT json_extract(i.body, '$.prompt') AS prompt, i.created_at AS at FROM items i JOIN concepts c ON c.id = i.concept_id WHERE c.goal_id = ? AND i.pack = 'plugin'
       UNION ALL
       SELECT json_extract(q.value, '$.question'), s.created_at FROM sessions s, json_each(s.assets, '$.lesson.checkQuestions') q WHERE s.goal_id = ? AND json_extract(q.value, '$.kind') = 'figure'
     ) ORDER BY at DESC`,
    goalId, goalId,
  ).map(({ prompt }) => prompt);
}

/** Whether a problem can be answered now: one of a plugin's can't while the plugin is off or gone. */
export function canBeAnswered(body: unknown): boolean {
  const { type, plugin } = body as Partial<FigureItem>;
  if (type !== "figure") return true;
  const { store, host } = pluginsHere() ?? {};
  return !!store && !!host?.list().some(({ id }) => id === plugin) && !pluginIsOff(store, plugin!);
}

export function hasExercises(title: string, goalId: string): boolean {
  return setterFor(title, goalId) !== undefined;
}

const inFence = (block: string): string => `\`\`\`interactive\n${block.trim()}\n\`\`\``;

export const pluginPack: Pack<FigureItem> = {
  id: "plugin",
  types: ["figure"],
  schema: FigureItemSchema,
  system: "",
  needsVerifier: false,
  minutesPerItem: 3,
  userPrompt: () => "",
  verify: async (item) => ({ item }),

  async supply(ctx, { concept, count, difficulty }) {
    const setter = setterFor(concept.title, ctx.goal.id);
    if (!setter) return [];
    const { manifest: { id, title, exercises: { kind, task } }, topics } = setter;
    const { store, host } = pluginsHere()!;
    const had: string[] = [];
    let room = MOST_AVOIDED;
    for (const block of askedIn(store, ctx.goal.id).flatMap(widgetsIn)) if ((room -= block.length) > 0) had.push(block);
    const set = await host.call(id, { method: "exercises", kind, task, topics, count, difficulty, avoid: had }, ctx.signal, true);
    // One that isn't as it should be is left out, as a model's would be.
    return (Array.isArray(set) ? set : []).flatMap((each) => {
      const { success, data } = ExerciseSchema.safeParse(each);
      if (!success || [data.block, ...(data.solved === undefined ? [] : [data.solved])].some((block) => block.includes("```") || !isOwn(block, id, kind))) return [];
      const { ask, block, key, answer, solution, solved, hints, difficulty: hard } = data;
      return [{
        type: "figure" as const, plugin: id, pluginName: title, kind, task, key, answer, hints, difficulty: hard,
        prompt: `${ask}\n\n${inFence(block)}`,
        solution: solved === undefined ? solution : `${solution}\n\n${inFence(solved)}`,
      }];
    }).slice(0, count);
  },

  async grade({ plugin, pluginName, kind, task, key }, response): Promise<GradeResult> {
    const { store, host } = pluginsHere() ?? {};
    if (!store || !host?.list().some(({ id }) => id === plugin)) throw new StateError("conflict", `This is graded by the ${pluginName} plugin, which isn't installed. Nothing was recorded.`);
    if (pluginIsOff(store, plugin)) throw new StateError("conflict", `This is graded by the ${pluginName} plugin, which is turned off. Nothing was recorded.`);
    const said = GradeSchema.safeParse(await host.call(plugin, { method: "grade", kind, task, description: key as Data, answer: response }, undefined, true).catch(() => null));
    if (!said.success) throw new StateError("conflict", `The ${pluginName} plugin couldn't grade this just now. Nothing was recorded: try again.`);
    const { score, feedback } = said.data;
    return { correct: score >= 0.8, score, feedback, grader: "deterministic" };
  },

  publicView: ({ type, prompt, hints, difficulty }) => ({ type, prompt, hints, difficulty }),
  revealView: ({ answer }) => ({ answer }),
  expectedText: ({ answer }) => answer,
};

function isOwn(block: string, plugin: string, kind: string): boolean {
  const widget = readWidget(block);
  return widget?.plugin === plugin && widget.kind === kind;
}
