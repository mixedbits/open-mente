import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SUGGEST_SYSTEM } from "../library/library.ts";
import { practiceTemplate } from "../packs/generate.ts";
import { practicePack, PRACTICE_PACKS } from "../packs/registry.ts";
import { EXTEND_SYSTEM } from "../planner/extend.ts";
import { PLANNER_SYSTEM } from "../planner/prompt.ts";
import { lessonPrompt } from "../session/lesson.ts";
import { LESSON_TEMPLATE, lessonSlots, lessonSystem, MORE_SYSTEM } from "../session/lesson-prompt.ts";
import { RECOMMEND_SYSTEM } from "../space/recommend.ts";
import { SYLLABUS_SYSTEM } from "../standing/fields.ts";
import { EDITABLE_KINDS, practiceKind } from "./kind-names.ts";
import { promptKind, promptKinds } from "./kinds.ts";
import { templateFor } from "./overrides.ts";
import { constantTemplate, lockedProblem, renderTemplate, withAppLocked, templateHash, type TemplatePiece } from "./template.ts";
import { LESSON_CASES } from "./lesson-cases.ts";
import type { ConceptView } from "../state/store.ts";

const FIGURES = [{ id: "f", code: "F1", caption: "A figure", page: 3 }];

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The lesson writer's instructions as the app made them before they were a template (PX5), by their hash. */
const LESSON_BEFORE: Record<string, string> = {
  "adding, grade 1": "c06f3ada72bf059d1b7a19c3cbce74a78ccee45c6c89888bccfc400110a14a91",
  "eigenvalues, adult": "4d653474576d0e78325d22ab2fc3abefb096bf8c60f6fef821ebc45fa2585a26",
  "limits, college": "b98e0713fd6b12ae09a881b2c1ba08deb2c50a2be3e869304fef7f05ea9a0fdb",
  "triangle area, grade 7": "280615c60e1584cb8798f190301278e38e256a7ab992cf2ed06d76d994a94d9f",
  "triangle area with figures": "3ad071d6ff099ec9cf1350668b98ce291bb16e11b3428fb7effe93492ec0e33c",
  "shapes, kindergarten": "4e1de9c3b242a9487970bf6379bbd73c24a6f72593c638d724c4b51bcdb97293",
  // The two science lessons draw figures since FE4: their instructions carry the FigureScript rule and lesson line format, with the help for their subject's kinds.
  "newton, grade 10": "cc44bc306ee8d4c855f14ff0c6c8d38678c0ed48ab6000674865302105c6c180",
  "cells, adult": "19bff1331b10108d90d36d6cac94e57a2661606305057f31c8b58ef81fe67148",
  "loops": "cfc07226ee0018cde8c3c81f3f3291809420858bb4267dbe899ea364806c8574",
  "estates-general": "020f84e060d2eff5ac036217481b8aef96639ad67c8e8a30f239e4e6420671d8",
  "gothic cathedrals": "7dda004e1c1a4e54c1681f1fd191dc8386b75435411f7aeab594a95964db6bdc",
  "vermeer": "9be54fe21a2edc45b8d26358dac91ec9d26e0eb1f7f9ca08e99044ef3d33bf2e",
  "essays, grade 5": "020f84e060d2eff5ac036217481b8aef96639ad67c8e8a30f239e4e6420671d8",
  "poetry, grade 3": "020f84e060d2eff5ac036217481b8aef96639ad67c8e8a30f239e4e6420671d8",
  "statistics, general": "dfe61fc02365c61f07f3e3fc2666277ba43766b3ed3ebaa1d8a3c28858086e00",
  "spanish, general": "2576e6a3816e931da1ba711ec5dc62b6cbc977b42b543d34c12ffc6f60f4c737",
  "public speaking": "020f84e060d2eff5ac036217481b8aef96639ad67c8e8a30f239e4e6420671d8",
};

describe("the lesson writer's instructions stay as they were (PX5)", () => {
  it.each(LESSON_CASES.map((c) => [c.name, c] as const))("%s", (name, c) => {
    const system = lessonSystem(c.goal, c.concept, c.figures ? { figures: FIGURES } : {});
    expect(hashOf(system)).toBe(LESSON_BEFORE[name]);
  });
});

describe("each kind's template is the app's instructions as they were (PX5)", () => {
  it("renders the lesson template with its slots filled to the instructions every lesson got", () => {
    const lesson = promptKind("lesson")!;
    for (const c of LESSON_CASES) {
      const opts = c.figures ? { figures: FIGURES } : {};
      expect(renderTemplate(lesson.app, lessonSlots(c.goal, c.concept, opts))).toBe(lessonSystem(c.goal, c.concept, opts));
    }
    // Every slot the template has is one the app fills, and described.
    const slots = LESSON_TEMPLATE.flatMap((p) => ("slot" in p ? [p.slot] : []));
    expect(lesson.slots.map((s) => s.name).sort()).toEqual([...slots].sort());
  });

  it("renders each kind of fixed instructions to its text as it is", () => {
    const fixed: Record<string, string> = { plan: PLANNER_SYSTEM, extension: EXTEND_SYSTEM, space_goals: RECOMMEND_SYSTEM, suggestions: SUGGEST_SYSTEM, syllabus: SYLLABUS_SYSTEM, check_questions: MORE_SYSTEM };
    for (const pack of PRACTICE_PACKS) fixed[practiceKind(pack)!] = practicePack(pack)!.system;
    for (const [id, text] of Object.entries(fixed)) expect(renderTemplate(promptKind(id)!.app), id).toBe(text);
  });

  it("lists every kind that can be changed, and marks the part that asks for the form in each", () => {
    const listed = promptKinds();
    expect(listed.filter((k) => !k.readOnly).map((k) => k.id).sort()).toEqual([...EDITABLE_KINDS].sort());
    for (const kind of listed) {
      const form = kind.app.filter((p) => p.form);
      expect(form.length, kind.id).toBeGreaterThan(0);
      expect(form.some((p) => "text" in p && /JSON object/.test(p.text)), kind.id).toBe(true);
    }
  });
});

describe("templates (PX5)", () => {
  it("splits fixed instructions at the part asking for the form, which ends at the rules or the end", () => {
    expect(constantTemplate("Intro.\n\nReturn ONLY a JSON object: {}\n\nRules:\n- one")).toEqual([{ text: "Intro.\n\n" }, { text: "Return ONLY a JSON object: {}", form: true }, { text: "\n\nRules:\n- one" }]);
    expect(constantTemplate("Intro.\n\nRules:\n- one\n\nReturn ONLY a JSON object: {}")).toEqual([{ text: "Intro.\n\nRules:\n- one\n\n" }, { text: "Return ONLY a JSON object: {}", form: true }]);
    expect(constantTemplate("No form asked for.")).toEqual([{ text: "No form asked for." }]);
  });

  it("leaves out a slot the app no longer fills", () => {
    expect(renderTemplate([{ text: "a" }, { slot: "gone" }, { text: "b" }], {})).toBe("ab");
  });

  it("hashes pieces the same whatever order their fields are in", () => {
    expect(templateHash([{ form: true, text: "x" } as TemplatePiece])).toBe(templateHash([{ text: "x", form: true }]));
    expect(templateHash([{ text: "x" }])).not.toBe(templateHash([{ text: "x", form: true }]));
  });

  it("takes the template changed in Settings when there is one, else the app's", () => {
    const app: TemplatePiece[] = [{ text: "app" }];
    expect(templateFor("plan", app, undefined)).toEqual({ kind: "plan", pieces: app, whose: "app", changedAt: null });
    const overrides = { plan: { pieces: [{ text: "mine" }], changedAt: "2026-12-17T00:00:00.000Z", baseHash: templateHash(app), base: app } };
    expect(templateFor("plan", app, overrides)).toMatchObject({ whose: "yours", pieces: [{ text: "mine" }], changedAt: "2026-12-17T00:00:00.000Z" });
    expect(templateFor("lesson", app, overrides).whose).toBe("app");
  });
});

describe("where a changed template is used (PX5)", () => {
  const changedAt = "2026-12-17T00:00:00.000Z";

  it("is used for a fresh lesson's instructions, with the app's parts for the concept in its slots", () => {
    const c = LESSON_CASES.find((l) => l.name === "triangle area, grade 7")!;
    const pieces: TemplatePiece[] = [{ text: "Write a short lesson.\n" }, { slot: "picture rules" }];
    const concept = { ...c.concept, mastery: { estimate: null, evidenceCount: 0 }, lessons: 0, placed: false } as unknown as ConceptView;
    const options = { minutes: 20, remediation: [], prereqTitles: [] };
    const prompt = lessonPrompt(c.goal, concept, options, null, { lesson: { pieces: withAppLocked(LESSON_TEMPLATE, pieces), changedAt, baseHash: "", base: [] } });
    const slots = lessonSlots(c.goal, c.concept);
    expect(prompt.system).toContain("Write a short lesson.\n");
    expect(prompt.system).toContain(slots["picture rules"]!);
    expect(prompt.system).toContain("Geometry figures.");
  });

  it("keeps a lesson's parts for check questions verbatim, put back where they go when a changed template lacks them", () => {
    const c = LESSON_CASES.find((l) => l.name === "triangle area, grade 7")!;
    const concept = { ...c.concept, mastery: { estimate: null, evidenceCount: 0 }, lessons: 0, placed: false } as unknown as ConceptView;
    const options = { minutes: 20, remediation: [], prereqTitles: [] };
    const app = lessonSystem(c.goal, concept);
    // Every unlocked piece kept but one text changed, and the locked ones taken out, as a template kept before had it.
    const changed = LESSON_TEMPLATE.filter((p) => !p.locked).map((p) => ("text" in p && p.text.startsWith("You are") ? { text: "You are a brief tutor.\n\n" } : p));
    const system = lessonPrompt(c.goal, concept, options, null, { lesson: { pieces: changed, changedAt, baseHash: "", base: [] } }).system;
    const slots = lessonSlots(c.goal, c.concept);
    expect(system).toBe(app.replace(/^You are OpenMente's tutor[^\n]*\n\n/, "You are a brief tutor.\n\n"));
    expect(system).toContain(slots["check rules"]!);
    expect(system).toContain(slots["check question forms"]!);
    expect(system).toContain("1–3 check questions with a short rubric each.");
  });

  it("puts locked pieces back after the piece before them, leaves out ones no longer the app's, and checks a save keeps them", () => {
    const app: TemplatePiece[] = [{ text: "a" }, { text: "L", locked: true }, { text: "b" }, { slot: "s", locked: true }];
    expect(withAppLocked(app, [{ text: "a" }, { text: "b" }])).toEqual(app);
    expect(withAppLocked(app, [{ text: "A" }, { text: "b" }])).toEqual([{ text: "A" }, { text: "L", locked: true }, { text: "b" }, { slot: "s", locked: true }]);
    expect(withAppLocked(app, [{ text: "a" }, { text: "old", locked: true }, { text: "b" }])).toEqual(app);
    expect(lockedProblem(app, app)).toBeNull();
    expect(lockedProblem(app, [{ text: "a" }, { slot: "s", locked: true }])).not.toBeNull();
    expect(lockedProblem(app, [...app, { text: "L", locked: true }])).not.toBeNull();
    expect(lockedProblem(app, [...app, { text: "x", locked: true }])).not.toBeNull();
    expect(lockedProblem([{ text: "plain" }], [{ text: "anything" }])).toBeNull();
  });

  it("is used for practice, and never for a check", () => {
    const math = practicePack("math")!;
    const overrides = { practice_math: { pieces: [{ text: "Mine." }], changedAt, baseHash: "", base: [] } };
    expect(practiceTemplate(math, "practice", overrides)).toMatchObject({ whose: "yours", pieces: [{ text: "Mine." }] });
    expect(practiceTemplate(math, "check", overrides)).toBeNull();
    expect(practiceTemplate(math, "practice", {})).toMatchObject({ whose: "app" });
  });
});
