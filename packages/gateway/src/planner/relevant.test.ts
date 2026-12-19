import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { fieldsIn, MAX_OTHERS, relevantCandidates, tellingWords } from "./relevant.ts";
import { freshPlanPrompt, leftOutOf } from "./run-build.ts";

describe("the goal's fields, by its words (PO1)", () => {
  it("finds the fields a goal is about", () => {
    expect(fieldsIn("Give me a refresher on Biochemistry")).toEqual(["Chemistry", "Biology"]);
    expect(fieldsIn("I want to pass an introductory Quantum Mechanics course.")).toEqual(["Physics"]);
    expect(fieldsIn("I am want to learn about Impressionism")).toEqual(["Art"]);
    expect(fieldsIn("Learn to cook Thai food")).toEqual([]);
  });

  it("isn't fooled by everyday words", () => {
    expect(fieldsIn("Personal finance: bonds and compound interest")).toEqual(["Economics"]);
    expect(fieldsIn("Martial arts conditioning")).toEqual([]);
    expect(fieldsIn("Software architecture for web apps")).toEqual(["Programming"]);
    expect(fieldsIn("This program covers enzymes and writing lab reports")).toEqual(["Chemistry"]);
  });

  it("isn't fooled by a word inside another", () => {
    // "art" in "start" and "artificial", "war" in "toward", "cell" in "excellent".
    expect(fieldsIn("Start working toward excellent artificial intelligence")).toEqual([]);
  });

  it("leaves generic and short words out of a title's telling words", () => {
    expect([...tellingWords("Review: the basics of enzyme kinetics")]).toEqual(["enzyme", "kinetics"]);
  });
});

describe("other goals' concepts worth offering (PO1)", () => {
  const others = [
    { title: "Sample spaces, events and the axioms of probability", field: null },
    { title: "Monet: series, light and time", field: "Art" },
    { title: "The hydrogen atom", field: "Physics" },
    { title: "Enzyme kinetics and inhibition", field: null },
    { title: "Amino acids and protein structure", field: null },
  ];

  it("keeps those in the goal's fields, by their sorted field or their title", () => {
    const kept = relevantCandidates("Give me a refresher on Biochemistry", ["Chemistry", "Biology"], others);
    expect(kept.map((c) => c.title)).toEqual(["Enzyme kinetics and inhibition", "Amino acids and protein structure"]);
  });

  it("keeps a concept outside the fields whose title shares two telling words with the goal", () => {
    const kept = relevantCandidates("Atomic spectra and the hydrogen atom", ["Music"], others);
    expect(kept.map((c) => c.title)).toEqual(["The hydrogen atom"]);
  });

  it("keeps none for a goal in other fields that they don't touch", () => {
    expect(relevantCandidates("Learn Spanish", ["Languages"], others)).toEqual([]);
  });

  it("keeps them all for a goal it can't place, as before", () => {
    // Another language, or a subject the field lists don't name: nothing is lost by it.
    expect(relevantCandidates("Aprender química orgánica", [], others)).toHaveLength(others.length);
  });

  it("keeps at most the closest few, in their order", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ title: i === 50 ? "Protein folding and protein structure" : `Cell topic ${i}`, field: "Biology" }));
    const kept = relevantCandidates("Protein structure", ["Biology"], many);
    expect(kept).toHaveLength(MAX_OTHERS);
    expect(kept.map((c) => c.title)).toContain("Protein folding and protein structure");
    expect(kept.map((c) => c.title)).toEqual([...kept].sort((a, b) => many.indexOf(a) - many.indexOf(b)).map((c) => c.title));
  });
});

describe("the planner's prompt for a biochemistry refresher, with five unrelated goals (PO1)", () => {
  let home: string;
  let store: Store;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-relevant-"));
    store = new Store(statePath(home));
  });
  afterEach(async () => {
    store.close();
    await rm(home, { recursive: true, force: true });
  });

  const goal = (statement: string) => store.createGoal({ kind: "competence", statement, weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
  let n = 0;
  /** A goal whose concepts were sorted into `field` (K1), as an approved roadmap's are. */
  function sortedGoal(statement: string, field: string, titles: string[]) {
    const g = goal(statement);
    const sub = `sub-${++n}`;
    store.db.run("INSERT INTO subfields (id, field, name, ladder, created_at) VALUES (?, ?, ?, 'academic', ?)", sub, field, `${field} ${n}`, new Date().toISOString());
    for (const title of titles) {
      const id = store.addConcept(g.id, { title, pack: "general", masteryCriteria: "Can do it" });
      store.db.run("UPDATE concepts SET subfield_id = ? WHERE id = ?", sub, id);
    }
    return g;
  }

  beforeEach(() => {
    sortedGoal("Probability theory", "Mathematics", ["Sample spaces, events and the axioms of probability", "The central limit theorem"]);
    sortedGoal("I want to become a great AI researcher who focuses on LLMs and how to improve them.", "Programming", ["Scaled dot-product attention and multi-head attention", "Tokenization: byte-pair encoding"]);
    sortedGoal("I am want to learn about Impressionism", "Art", ["Monet: series, light and time", "Degas: drawing, artificial light and the modern figure"]);
    sortedGoal("I want to pass an introductory Quantum Mechanics course.", "Physics", ["The hydrogen atom", "The uncertainty principle"]);
    sortedGoal("I want to have the skills of a Math Olympiad", "Mathematics", ["The pigeonhole (box) principle"]);
  });

  it("offers none of their concepts, and no rule about them", () => {
    const g = store.createGoal({ kind: "course", statement: "Give me a refresher on Biochemistry", why: "I want pass a quick review course.", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    const { user } = freshPlanPrompt(store, g, null, {});
    expect(user).not.toMatch(/other goals already contain/);
    expect(user).not.toMatch(/sameAs/);
    for (const t of ["probability", "attention", "Monet", "hydrogen", "pigeonhole"]) expect(user).not.toContain(t);
  });

  it("finds the fields by the learner's words, not a course document's prose", async () => {
    const g = store.createGoal({ kind: "course", statement: "Give me a refresher on Biochemistry", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    // "program", "history" and "writing" would put it in Programming, History and Writing.
    store.setSource(g.id, "syllabus", "Syllabus", "This program covers the history of the field and writing lab reports.");
    const { user } = freshPlanPrompt(store, g, null, {});
    expect(user).toContain("writing lab reports");
    for (const t of ["dot-product", "Tokenization", "Monet", "probability"]) expect(user).not.toContain(t);
  });

  it("says what was left out, for the prompt's editor (PO3)", () => {
    const g = store.createGoal({ kind: "course", statement: "Give me a refresher on Biochemistry", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    const [concepts] = leftOutOf(store, g);
    expect(concepts).toBe('9 concepts of other goals that aren\'t about Chemistry or Biology: from "I want to have the skills of a Math Olympiad", "I want to pass an introductory Quantum Mechanics course.", "I am want to learn about Impressionism" and 2 more.');
    // What it says is so: none of those goals' concepts is in the prompt.
    expect(freshPlanPrompt(store, g, null, {}).user).not.toContain("Monet");
    // A goal the code can't place loses nothing, so nothing is said.
    expect(leftOutOf(store, goal("Learn to cook Thai food"))).toEqual([]);
  });

  it("offers the Impressionism concepts to an art history goal, without saying they're not started", () => {
    const g = goal("A survey of art history, from cave paintings to modern art");
    const { user } = freshPlanPrompt(store, g, null, {});
    expect(user).toContain('S1: "Monet: series, light and time"\n');
    expect(user).toContain('S2: "Degas: drawing, artificial light and the modern figure"\n');
    expect(user).not.toContain("not started");
    expect(user).not.toContain("hydrogen");
  });
});
