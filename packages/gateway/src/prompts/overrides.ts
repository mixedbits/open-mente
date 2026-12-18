import type { Config } from "../config.ts";
import type { EditableKind } from "./kind-names.ts";
import { constantTemplate, renderTemplate, withAppLocked, type TemplatePiece } from "./template.ts";

/** The kinds whose instructions were changed in Settings (PX5), by kind: for every learner, as the model settings are. */
export type PromptOverrides = Config["prompts"];

/** The instructions' template a fresh build of a kind uses: the app's, or the one changed in Settings. */
export interface ChosenTemplate {
  kind: EditableKind;
  pieces: readonly TemplatePiece[];
  whose: "app" | "yours";
  /** When it was changed; null for the app's. */
  changedAt: string | null;
}

/**
 * The template a fresh build of `kind` uses: the one changed in Settings if there is one, else the app's. `overrides`
 * is undefined where none could be read (a test's made-up settings): the app's then.
 */
export function templateFor(kind: EditableKind, app: readonly TemplatePiece[], overrides: PromptOverrides | undefined): ChosenTemplate {
  const changed = overrides?.[kind];
  if (!changed) return { kind, pieces: app, whose: "app", changedAt: null };
  // The app's locked parts (a lesson's check questions) are always the app's, as they are now.
  return { kind, pieces: withAppLocked(app, changed.pieces), whose: "yours", changedAt: changed.changedAt };
}

/** A fresh build's instructions for a kind whose app instructions are fixed text, and the template they are made from. */
export function constantSystem(kind: EditableKind, appText: string, overrides: PromptOverrides | undefined): { system: string; template: ChosenTemplate } {
  const template = templateFor(kind, constantTemplate(appText), overrides);
  return { system: renderTemplate(template.pieces), template };
}
