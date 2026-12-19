import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { redoRoadmap, type QueueItem } from "./api.ts";
import { howText } from "./howMade.ts";
import { aboutText, ChangeMarks, LeftOut, offersEditAgain, PromptArea, PromptChoiceControl, PromptFailureActions, startFor, targetOf } from "./PromptChoice.tsx";
import { aroundChanges, choiceHint, choiceToSend, editorPieces, isChanged, sameState, sentPieces, undone, withMaterialToggled, withText, wordDiff } from "./promptChoice.ts";

// Building a lesson or a roadmap again with the prompt chosen (PX3).

const LAST = { available: true as const, start: "last" as const, recordId: 7, version: 3, system: [{ text: "You write lessons." }], user: [{ text: "Teach osmosis.\n" }, { material: "a".repeat(64), label: "source", words: 11 }, { text: "\nJSON only." }], tokens: 900, learnerName: "Sam" };

describe("the choice of prompt (PX3)", () => {
  it("is fresh unless something else is picked: the request is then as before", () => {
    const same = sameState(LAST);
    expect(choiceToSend("fresh", same)).toBeUndefined();
    expect(choiceToSend("same", same)).toEqual({ how: "same", fromRecordId: 7 });
    expect(startFor(same)).toBe("last");
  });

  it("can't be the same as last time for what was made before prompts were kept, and says why", () => {
    const same = sameState({ available: false, reason: "This lesson was made before prompts were kept.", learnerName: null });
    expect(same).toEqual({ available: false, reason: "This lesson was made before prompts were kept." });
    expect(choiceToSend("same", same)).toBeUndefined();
    expect(startFor(same)).toBe("fresh");
    const html = renderToStaticMarkup(<PromptChoiceControl how="fresh" onPick={() => {}} same={same} what="lesson" learnerName={null} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="This lesson was made before prompts were kept\."[^>]*>Same as last time<\/button>/);
    expect(html).toContain("Same as last time: This lesson was made before prompts were kept.");
  });

  it("shows the three choices, the one picked marked, with a line on what it builds from", () => {
    const html = renderToStaticMarkup(<PromptChoiceControl how="same" onPick={() => {}} same={sameState(LAST)} what="draft" learnerName="Sam" />);
    expect(html).toContain("Prompt:");
    for (const label of ["Build it fresh", "Same as last time", "Edit…"]) expect(html).toContain(label);
    expect(html).toMatch(/aria-checked="true" class="active"[^>]*>Same as last time/);
    expect(html).toContain("Exactly the prompt the draft you have was made from.");
    expect(choiceHint("fresh", "lesson", "Sam")).toBe("From the goal, Sam's profile and your settings as they are now.");
    expect(choiceHint("fresh", "lesson", null)).toBe("From the goal, your profile and your settings as they are now.");
  });
});

describe("the editor (PX3)", () => {
  const start = { system: editorPieces(LAST.system), user: editorPieces(LAST.user) };

  it("shows text to change and material as chips, which can be removed and put back", () => {
    const html = renderToStaticMarkup(<PromptArea title="Request" pieces={start.user} onChange={() => {}} />);
    expect(html).toContain("<legend>Request</legend>");
    expect(html.match(/<textarea/g)).toHaveLength(2);
    expect(html).toContain("source · 11 words");
    expect(html).toContain('aria-label="Remove source"');
    const removed = withMaterialToggled(start.user, 1);
    const shown = renderToStaticMarkup(<PromptArea title="Request" pieces={removed} onChange={() => {}} />);
    expect(shown).toContain("<del>source · 11 words</del>");
    expect(shown).toContain("Put back");
    expect(sentPieces(removed)).toEqual([{ text: "Teach osmosis.\n" }, { text: "\nJSON only." }]);
    expect(sentPieces(start.user)).toEqual([{ text: "Teach osmosis.\n" }, { material: "a".repeat(64) }, { text: "\nJSON only." }]);
  });

  it("marks what was changed, and Undo my changes puts it all back", () => {
    expect(isChanged(start)).toBe(false);
    const edited = { ...start, user: withMaterialToggled(withText(start.user, 0, "Teach osmosis with a kitchen analogy.\n"), 1) };
    expect(isChanged(edited)).toBe(true);
    const back = { system: undone(edited.system), user: undone(edited.user) };
    expect(isChanged(back)).toBe(false);
    expect(back).toEqual(start);
  });

  it("marks added words and removed words", () => {
    expect(wordDiff("Teach osmosis simply.", "Teach osmosis with a kitchen analogy.")).toEqual([
      { kind: "same", text: "Teach osmosis " },
      { kind: "removed", text: "simply." },
      { kind: "added", text: "with a kitchen analogy." },
    ]);
    expect(wordDiff("a b c", "a b c")).toEqual([{ kind: "same", text: "a b c" }]);
    const html = renderToStaticMarkup(<ChangeMarks before="Keep it short." after="Keep it very short." />);
    expect(html).toContain("<ins>very </ins>");
    const long = `${"word ".repeat(40)}end`;
    const cut = aroundChanges(wordDiff(long, `${long} more`));
    expect(cut[0]!.text.startsWith("… ")).toBe(true);
    expect(cut[cut.length - 1]).toEqual({ kind: "added", text: " more" });
  });
});

describe("a build with an edited prompt that failed (PX3)", () => {
  const failed: QueueItem = {
    id: "q1",
    kind: "lesson",
    goalSlug: "biology",
    goalStatement: "Biology basics",
    learnerId: "l1",
    learnerName: null,
    conceptId: "c1",
    conceptTitle: "Osmosis",
    context: null,
    state: "failed",
    stage: null,
    message: "The model's answer wasn't a lesson the app can read: your edit to the prompt may have changed the part that asks for its form.",
    promptHow: "edited",
  };

  it("offers Edit again and Build it fresh, for an edited build only", () => {
    expect(offersEditAgain(failed)).toBe(true);
    expect(offersEditAgain({ ...failed, promptHow: "same" })).toBe(false);
    expect(offersEditAgain({ ...failed, state: "waiting" })).toBe(false);
    const html = renderToStaticMarkup(<PromptFailureActions item={failed} cost={null} />);
    expect(html).toContain("Edit again");
    expect(html).toContain("Build it fresh");
    expect(renderToStaticMarkup(<PromptFailureActions item={{ ...failed, promptHow: null }} cost={null} />)).toBe("");
  });

  it("edits the lesson's or the roadmap's prompt again", () => {
    expect(targetOf(failed)).toEqual({ kind: "lesson", goal: "biology", conceptId: "c1" });
    expect(aboutText(failed)).toBe('a new lesson for "Osmosis"');
    const plan = { ...failed, kind: "plan" as const, conceptId: null, conceptTitle: null };
    expect(targetOf(plan)).toEqual({ kind: "plan", goal: "biology", conceptId: null });
    expect(aboutText(plan)).toBe("a new roadmap draft");
  });
});

describe("how a version was built, on its page (PX3)", () => {
  it("reads well", () => {
    expect(howText("fresh", null)).toBe("Built fresh");
    expect(howText("same", 2)).toBe("Same as last time");
    expect(howText("edited", 2)).toBe("Edited, from version 2");
    expect(howText("edited", null)).toBe("Edited");
  });
});

describe("starting the roadmap over with a prompt chosen (PX3)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is one call: the choice goes with the confirmation, and the queue comes back with the answer", async () => {
    const sent: { path: string; body: unknown }[] = [];
    const queue = { items: [], held: false };
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => (sent.push({ path, body: JSON.parse(String(init.body)) }), Response.json({ ok: true, removedSubgoals: 0, queue })));
    const done = await redoRoadmap("stats", { how: "same", fromRecordId: 7 });
    expect(sent).toEqual([{ path: "/api/goals/stats/plan/redo", body: { confirm: true, prompt: { how: "same", fromRecordId: 7 } } }]);
    expect(done.queue).toEqual(queue);
  });

  it("refused, says why, and nothing else is asked", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => (calls++, Response.json({ ok: false, error: "pdf_not_sendable", message: "The draft you have was planned from the goal's PDF itself." }, { status: 409 })));
    await expect(redoRoadmap("stats", { how: "same", fromRecordId: 7 })).rejects.toThrow("planned from the goal's PDF");
    expect(calls).toBe(1);
  });
});

describe("what a roadmap's prompt leaves out (PO3)", () => {
  it("lists it, with how to have it back, and shows nothing when nothing was left out", () => {
    const html = renderToStaticMarkup(<LeftOut items={['5 concepts of other goals that aren\'t about Chemistry or Biology: from "Probability theory".', "What you've proven in Mathematics."]} />);
    expect(html).toContain("Left out, as not about this goal (to have something back, say so in the request):");
    expect(html).toContain("<li>5 concepts of other goals that aren&#x27;t about Chemistry or Biology: from &quot;Probability theory&quot;.</li>");
    expect(html).toContain("<li>What you&#x27;ve proven in Mathematics.</li>");
    expect(renderToStaticMarkup(<LeftOut items={[]} />)).toBe("");
  });
});
