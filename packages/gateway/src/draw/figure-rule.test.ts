import { SKETCH_BRIEF, SKETCH_HELP } from "@openmente/sketch";
import { FIGURES_BRIEF, FIGURES_HELP, HELP_KINDS, recipeFor, renderFigure } from "figurefactory";
import { describe, expect, it } from "vitest";
import { FIGURE_AFTER_JSON, FIGURE_HELP_TOKENS, FIGURE_RULE, FIGURE_RULE_TOKENS, figureHelpFor, lessonFigureRule, MOLECULE_RULE, SUBJECT_GUIDANCE_TOKENS, subjectFigureGuidance } from "./figure-rule.ts";

// FE4: what the tutors are told about drawing, figures in place of sketches.

describe("the figure rule in a text tutor's instructions", () => {
  it("carries the figures brief and the rules a figure keeps, and nothing of the sketch language", () => {
    expect(FIGURE_RULE).toContain(FIGURES_BRIEF);
    expect(FIGURE_RULE).toContain('language is "figure"');
    expect(FIGURE_RULE).toContain("answer in words when words answer it");
    expect(FIGURE_RULE).toContain("One figure a reply unless asked for more");
    expect(FIGURE_RULE).toContain("never works out, shows or hints at the answer");
    // The dedicated paths come first where they fit (D161, until FE6).
    expect(FIGURE_RULE).toContain("Vectors, graph and geometry blocks are for math only");
    expect(FIGURE_RULE).toContain("a molecule, an organ, apparatus");
    expect(FIGURE_RULE).not.toContain(SKETCH_BRIEF.slice(0, 80));
    expect(FIGURE_RULE).not.toContain("```sketch");
    expect(FIGURE_RULE).not.toContain(FIGURES_HELP.slice(0, 200));
  });

  it("is counted whole, and stays short: it is in every cached instruction", () => {
    expect(FIGURE_RULE_TOKENS * 4).toBeGreaterThanOrEqual(FIGURE_RULE.length);
    expect(FIGURE_RULE.length).toBeLessThan(1600);
  });
});

describe("the figures help in a turn", () => {
  it("comes after the learner's words only when they ask for a picture, with no sketch help", () => {
    expect(figureHelpFor("What is a cell?")).toBe("");
    const help = figureHelpFor("Draw a cell");
    expect(help.startsWith("\n\n(If a picture would help answer this, you can draw one: ")).toBe(true);
    expect(help).toContain(FIGURES_HELP);
    expect(help).not.toContain(SKETCH_HELP.slice(0, 80));
    expect(FIGURE_HELP_TOKENS * 4).toBeGreaterThanOrEqual(help.length);
  });

  it("tells a JSON tutor to put the figure after its JSON, and is counted with that too", () => {
    const help = figureHelpFor("Can you sketch the water cycle?", FIGURE_AFTER_JSON);
    expect(help.endsWith(`\n${FIGURE_AFTER_JSON})`)).toBe(true);
    expect(FIGURE_HELP_TOKENS * 4).toBeGreaterThanOrEqual(help.length);
  });
});

describe("the figures help in a subject's lessons", () => {
  const SUBJECTS = ["chemistry", "biochemistry", "biology", "physics", "earth-science", "system-design"] as const;
  it("has the kinds its recipe names, and is shorter than the whole; general science, or no subject, has it whole", () => {
    for (const subject of SUBJECTS) {
      const rule = lessonFigureRule([subject])!;
      const recipe = subjectFigureGuidance([subject]);
      const headings = [...rule.matchAll(/^## .*`.*$|^## (?:Steps|Motion).*$/gm)].join(" ");
      for (const kind of HELP_KINDS.filter((k) => recipe.includes(`\`${k}\``))) expect(headings.toLowerCase(), `${subject}: ${kind}`).toContain(kind);
      expect(rule).not.toContain(FIGURES_HELP);
      expect(rule.length).toBeLessThan(lessonFigureRule(["science"])!.length + recipe.length);
      // A learner may ask for any kind.
      expect(figureHelpFor("draw it in 3D", "", [subject])).toContain(FIGURES_HELP);
    }
    expect(lessonFigureRule(["science"])).toContain(FIGURES_HELP);
    expect(lessonFigureRule(["biology", "science"])).toContain(FIGURES_HELP);
  });
});

describe("a subject's drawing guidance (FigureFactory's recipes)", () => {
  it("is the recipe of each group, at most two, none for the general science group", () => {
    expect(subjectFigureGuidance(["biology"])).toBe(recipeFor("biology"));
    expect(subjectFigureGuidance(["system-design"])).toBe(recipeFor("computing"));
    expect(subjectFigureGuidance(["earth-science"])).toBe(recipeFor("earth-science"));
    expect(recipeFor("earth-science")).toBeTruthy();
    expect(subjectFigureGuidance(["science"])).toBe("");
    expect(subjectFigureGuidance([])).toBe("");
    const three = subjectFigureGuidance(["chemistry", "biochemistry", "biology"]);
    expect(three).toBe(`${recipeFor("chemistry")}\n\n${recipeFor("biochemistry")}\n\n${MOLECULE_RULE}`);
  });

  it("says how molecules are drawn, in chemistry and biochemistry only, with rows that draw as they are", () => {
    for (const subject of ["chemistry", "biochemistry"] as const) {
      expect(lessonFigureRule([subject])!.split(MOLECULE_RULE)).toHaveLength(2);
      expect(figureHelpFor("draw me a hydrogen bond", "", [subject])).toContain(MOLECULE_RULE);
    }
    for (const subject of ["biology", "physics", "system-design"] as const) expect(lessonFigureRule([subject])).not.toContain(MOLECULE_RULE);
    const rows = [...MOLECULE_RULE.matchAll(/`((?:smiles|view|interactions|atom) [^`]+)`/g)].map((match) => match[1]!);
    const [bond, several, marked] = [rows.slice(1, 4), rows.slice(4, 6), rows.slice(6)];
    expect(bond).toEqual(['smiles "O.O"', "view 3d", 'interactions [{"from":0,"to":1,"label":"hydrogen bond"}]']);
    expect(several).toHaveLength(2);
    expect(marked).toHaveLength(4);
    for (const [example, said] of [[bond, ["hydrogen bond"]], [several, ["hydrogen bond"]], [marked, ["Amino", "Thiol", "Carboxyl"]]] as const) {
      const drawn = renderFigure(["molecule Example", ...example].join("\n"));
      expect(drawn).toMatchObject({ ok: true, mustFix: [] });
      for (const label of said) expect(drawn.ok && drawn.svg).toContain(label);
    }
  });

  it("goes with the lesson rule and with a turn that asks for a picture, and nowhere else", () => {
    expect(lessonFigureRule(["biology"])).toContain(recipeFor("biology")!);
    expect(lessonFigureRule([])).toBeNull();
    expect(figureHelpFor("draw me a heart", "", ["biology"])).toContain(recipeFor("biology")!);
    expect(figureHelpFor("why do hearts beat?", "", ["biology"])).toBe("");
    expect(figureHelpFor("draw me a heart")).not.toContain(recipeFor("biology")!);
  });

  it("is counted at its most: the two longest recipes and the rule for molecules", () => {
    const longest = Math.max(...(["chemistry", "physics", "biology"] as const).map((s) => recipeFor(s)!.length));
    expect(SUBJECT_GUIDANCE_TOKENS * 4).toBeGreaterThanOrEqual(longest);
    expect(Math.max(subjectFigureGuidance(["chemistry", "physics"]).length, subjectFigureGuidance(["chemistry", "biochemistry"]).length)).toBeLessThanOrEqual(SUBJECT_GUIDANCE_TOKENS * 4);
  });
});
