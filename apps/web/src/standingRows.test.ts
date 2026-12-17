import { describe, expect, it } from "vitest";
import type { ExamReady, SetUpState, StandingExamView, StandingGap, StandingOf, StandingSubfield } from "./api.ts";
import { byProgress, isConfirmed, levelName, nextAction, progressOf, setUpStatus } from "./standingRows.ts";

const NAMES = ["Elementary school", "Middle school", "High school"];

/** A subject whose levels have five topics each, with how many of each are done. The list starts at `from`. */
function subject(standing: Partial<StandingOf>, done: number[] = [0, 0, 0], from = 0, name = "Probability"): StandingSubfield {
  const rungs = NAMES.map((n, rung) => ({ rung, name: n, capability: "", entries: Array.from({ length: 5 }, (_, id) => ({ id, text: "", concepts: [], mastered: id < done[rung]! })), masteredCount: done[rung]!, met: done[rung]! >= 4 }));
  return { id: name, name, ladder: { id: "academic", name: "Academic" }, conceptCount: 1, rungs: rungs.filter((r) => r.rung >= from), standing: { provisional: -1, held: -1, examined: null, rusty: false, next: null, ahead: null, unwritten: null, ...standing } };
}

describe("a subject's row", () => {
  it("names the level reached by its position, also when the list starts higher", () => {
    expect(levelName(subject({}))).toBe("Starting out");
    expect(levelName(subject({ held: 1 }, [0, 4, 0], 1))).toBe("Middle school");
    expect(levelName(subject({ held: 1, examined: 2 }, [0, 4, 4], 1))).toBe("High school");
  });

  it("is confirmed only by an exam for the level shown", () => {
    expect(isConfirmed(subject({ held: 1 }))).toBe(false);
    expect(isConfirmed(subject({ held: 2, examined: 1 }))).toBe(false);
    expect(isConfirmed(subject({ held: 1, examined: 1 }))).toBe(true);
  });

  it("says how many topics are left, and fills as the 80% needed are done", () => {
    expect(progressOf(subject({ next: { rung: 1, name: "Middle school", entriesLeft: 3 } }, [0, 1, 0]))).toEqual({ share: 0.25, text: "3 topics to Middle school" });
    expect(progressOf(subject({ next: { rung: 1, name: "Middle school", entriesLeft: 1 } }, [0, 3, 0]))!.text).toBe("1 topic to Middle school");
    expect(progressOf(subject({ next: null }))).toBeNull();
    // The next level's own topics are done, but two before it have slipped: not full.
    expect(progressOf(subject({ held: 1, next: { rung: 2, name: "High school", entriesLeft: 2 } }, [0, 2, 4]))!.share).toBeCloseTo(4 / 6);
  });

  it("offers one action: the exam under way, then one to take, then a goal for what no goal covers", () => {
    const open = { status: "open" } as StandingExamView;
    const ready: ExamReady = { rung: 1, name: "Middle school", originalWork: false };
    const notReady: ExamReady = { rung: null, reason: "" };
    const gap = (inGoals: boolean): StandingGap => ({ rung: 1, rungName: "Middle school", needed: 1, entries: [{ text: "Ratios", rungName: "Middle school", inGoals }] });
    expect(nextAction(ready, open, gap(false))?.kind).toBe("continue-exam");
    expect(nextAction(ready, { ...open, status: "done" }, gap(false))?.kind).toBe("exam");
    expect(nextAction(notReady, undefined, gap(false))?.kind).toBe("plan");
    expect(nextAction(notReady, undefined, gap(true))).toBeNull();
  });

  it("says where setting it up stands, and offers that after an exam", () => {
    const idle: SetUpState = { running: false, error: null, now: null, waiting: [], done: 0, total: 0, failed: {} };
    expect(setUpStatus("a", [], idle)).toBeNull();
    expect(setUpStatus("a", ["a"], idle)).toEqual({ kind: "needed" });
    expect(setUpStatus("a", ["a"], { ...idle, failed: { a: "No answer." } })).toEqual({ kind: "failed", message: "No answer." });
    expect(setUpStatus("a", ["a"], { ...idle, running: true, waiting: ["a"], failed: { a: "No answer." } })).toEqual({ kind: "waiting" });
    expect(setUpStatus("a", ["a"], { ...idle, running: true, now: { subfieldId: "a", name: "Algebra", step: "writing" } })).toEqual({ kind: "now", text: "Writing its topics" });
    const ready: ExamReady = { rung: 1, name: "Middle school", originalWork: false };
    expect(nextAction(ready, undefined, undefined, { kind: "needed" })).toEqual({ kind: "exam", ready });
    expect(nextAction(undefined, undefined, undefined, { kind: "needed" })).toEqual({ kind: "set-up", again: false });
    expect(nextAction(undefined, undefined, undefined, { kind: "failed", message: "" })).toEqual({ kind: "set-up", again: true });
    expect(nextAction(undefined, undefined, undefined, { kind: "waiting" })).toBeNull();
  });

  it("puts the furthest along first", () => {
    const next = { rung: 1, name: "Middle school", entriesLeft: 2 };
    const rows = [subject({ next }, [0, 0, 0], 0, "Algebra"), subject({ next }, [0, 2, 0], 0, "Statistics"), subject({ held: 1 }, [0, 4, 0], 0, "Geometry")];
    expect(rows.sort(byProgress).map((s) => s.name)).toEqual(["Geometry", "Statistics", "Algebra"]);
  });
});
