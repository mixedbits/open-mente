import type { Context } from "@openclaw/ai";
import type { Store } from "../state/store.ts";
import { currentUsageScope } from "../usage/scope.ts";

/** The languages the app teaches in. A learner's is set in their profile. */
export const LANGUAGES = ["en-US"] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = "en-US";

const RULES: Record<Language, string> = {
  "en-US": `Language: write in American English (en-US), with American spelling and usage (color, center, practice, organize, gray), whatever spelling the rest of these instructions, the learner's messages or a source uses. Leave as they are: quotations, titles and names, text you are asked to copy, a document's own words when you rebuild or clean them up, code, and the keywords and field names a format asks for. Words of another language being taught are written in that language, and a translation in the language it is asked for in.`,
};

let here: Store | undefined;
/** Whose profiles the language is read from. One to a gateway; with none set, the default language is asked for. */
export function setLanguageStore(store: Store | undefined): void {
  here = store;
}

/** The language of the call being made: that of the learner whose goal it is for, else of the learner shown. */
function currentLanguage(): Language {
  let set: string | undefined;
  try {
    const { goalId } = currentUsageScope();
    set = (goalId ? here?.learnerOf(goalId) : here?.currentLearner())?.language;
  } catch {
    // The goal was deleted meanwhile.
  }
  return LANGUAGES.find((l) => l === set) ?? DEFAULT_LANGUAGE;
}

/** A call's instructions with the learner's language after them: `createStreamer` adds it to every call. */
export function withLanguage(context: Context): Context {
  return { ...context, systemPrompt: [context.systemPrompt, RULES[currentLanguage()]].filter(Boolean).join("\n\n") };
}
