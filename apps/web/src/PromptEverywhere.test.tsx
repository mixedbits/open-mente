import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getPromptToEdit, targetFields, type QueueItem, type StandingSubfield } from "./api.ts";
import { aboutText, EditAgainActions, offersEditAgain, PromptChoiceControl, PromptMenu, rebuildItem, targetOf } from "./PromptChoice.tsx";
import { choiceHint, editorPieces, promptMenuChoices, sameState } from "./promptChoice.ts";
import { StandingRow } from "./StandingRow.tsx";
import { askAgain } from "./useCheckpointQueue.ts";

// The choice of prompt everywhere else (PX4): a raised target's additions, a concept's problems, a space's goals,
// suggested resources, a subject's syllabus, a worksheet made again and a check made again before it is started.

const SAME = sameState({ available: true, start: "last", recordId: 4, version: 2, system: [], user: [], tokens: 10, learnerName: null });
const NONE = sameState({ available: false, reason: "No problems on this concept were written with a prompt kept: write them fresh.", learnerName: null });

afterEach(() => vi.unstubAllGlobals());

describe("the ⌄ beside a button that builds fresh (PX4)", () => {
  it("offers the same prompt as last time and an edit, each saying what it does", () => {
    const choices = promptMenuChoices(SAME, null, "problems", true);
    expect(choices.map((c) => c.label)).toEqual(["Same as last time", "Edit the prompt…"]);
    expect(choices.every((c) => !c.disabled)).toBe(true);
    expect(choices[0]!.hint).toBe("Exactly the prompt the latest problems were written with.");
    expect(choices[1]!.hint).toBe("Opens the prompt, to change it before it is built.");
  });

  it("says why the same prompt can't be chosen, or an edit, and waits while it finds out", () => {
    const [same, edit] = promptMenuChoices(NONE, "This worksheet is over several concepts: it is made again fresh or the same, not edited.", "worksheet", true);
    expect(same).toMatchObject({ disabled: true, hint: "No problems on this concept were written with a prompt kept: write them fresh." });
    expect(edit).toMatchObject({ disabled: true, hint: "This worksheet is over several concepts: it is made again fresh or the same, not edited." });
    expect(promptMenuChoices(null, null, "suggestions", true)[0]).toMatchObject({ disabled: true, hint: "Looking for last time's prompt" });
  });

  it("never offers an edit for a check: Make a different one is fresh or the same", () => {
    expect(promptMenuChoices(SAME, null, "check", false).map((c) => c.label)).toEqual(["Same as last time"]);
    const html = renderToStaticMarkup(<PromptMenu target={{ kind: "checkpoint", assessment: "a1" }} what="check" about="a different check" label="Prompt for a different one" editable={false} onRun={async () => null} />);
    expect(html).toContain('aria-label="Prompt for a different one"');
    expect(html).toContain('aria-haspopup="menu"');
  });

  it("names what each kind's last time was", () => {
    expect(choiceHint("same", "additions", null)).toBe("Exactly the prompt the additions you have were proposed with.");
    expect(choiceHint("same", "goals", null)).toBe("Exactly the prompt the goals you have were recommended with.");
    expect(choiceHint("same", "worksheet", null)).toBe("Exactly the prompt this worksheet was made from.");
    expect(choiceHint("same", "syllabus", null)).toBe("Exactly the prompt this subject's levels were last written with.");
    expect(choiceHint("fresh", "syllabus", "Sam")).toBe("From the subject and the levels to write now.");
    expect(choiceHint("fresh", "goals", "Sam")).toBe("From the goal, Sam's profile and your settings as they are now.");
  });
});

describe("a ⌄ while what it starts is under way (PX4 review)", () => {
  it("can't be opened", () => {
    const html = renderToStaticMarkup(<PromptMenu target={{ kind: "suggestions", goal: "bio" }} what="suggestions" about="suggested resources" label="Prompt for the suggestions" disabled onRun={async () => null} />);
    expect(html).toMatch(/<button[^>]*aria-haspopup="menu"[^>]*disabled=""/);
  });
});

describe("Try again on a check made again (PX4 review)", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const item = { id: "q5", kind: "checkpoint", goalSlug: "bio", goalStatement: "Biology", learnerId: "l1", learnerName: null, conceptId: null, conceptTitle: null, context: null, state: "failed", stage: null, message: "x", againOf: "a1" } as QueueItem;

  it("tries the failed item again as it is (its pledge and prompt kept), not asking for a new check without the pledge", async () => {
    const fetchMock = vi.fn(async () => json({ items: [], held: false }));
    vi.stubGlobal("fetch", fetchMock);
    await askAgain({ kind: "failed", message: "x", progress: { item } as never }, "bio", null, false);
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toBe("/api/lesson-queue/q5/retry");
  });

  it("asks anew for one taken out of the queue, and a refusal comes back to be shown", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "pledge_required", message: "Confirm you'll answer on your own." }), { status: 409, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(askAgain({ kind: "stopped" }, "bio", null, false)).rejects.toThrow("Confirm you'll answer on your own.");
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toBe("/api/lesson-queue/checkpoint");
  });
});

describe("the segmented choice (PX4)", () => {
  it("hides Edit… where it is never offered, and disables it with the reason where it isn't here", () => {
    const noEdit = renderToStaticMarkup(<PromptChoiceControl how="fresh" onPick={() => {}} same={SAME} what="check" learnerName={null} editable={false} />);
    expect(noEdit).not.toContain("Edit…");
    const why = "Its levels are all written: setting it up only matches your concepts to them, with no prompt to choose.";
    const html = renderToStaticMarkup(<PromptChoiceControl how="fresh" onPick={() => {}} same={SAME} what="additions" learnerName={null} noEdit={why} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Its levels are all written[^"]*"[^>]*>Edit…<\/button>/);
    expect(html).toContain(`Edit…: ${why}`);
  });
});

describe("Edit again for a build run at once (PX4)", () => {
  it("offers Edit again and Build it fresh, with its cost", () => {
    const kept = { prompt: { system: editorPieces([{ text: "You write problems." }]), user: editorPieces([{ text: "Five more." }]) }, recordId: null };
    const html = renderToStaticMarkup(<EditAgainActions target={{ kind: "practice", goal: "bio", conceptId: "c1", difficulty: 2 }} about="5 more problems" kept={kept} cost={null} onRun={async () => null} />);
    expect(html).toContain("Edit again");
    expect(html).toContain("Build it fresh");
  });
});

describe("a worksheet made again, in the queue (PX4)", () => {
  const failed: QueueItem = {
    id: "q9",
    kind: "worksheet",
    goalSlug: "biology",
    goalStatement: "Biology",
    learnerId: "l1",
    learnerName: null,
    conceptId: null,
    conceptTitle: null,
    context: "{}",
    state: "failed",
    stage: null,
    message: "The model's answer wasn't a worksheet the app can read: your edit to the prompt may have changed the part that asks for its form.",
    promptHow: "edited",
    againOf: "w1",
  };

  it("is edited again as the worksheet it makes again, in place of the item", async () => {
    expect(offersEditAgain(failed)).toBe(true);
    expect(targetOf(failed)).toEqual({ kind: "worksheet", worksheet: "w1" });
    expect(aboutText(failed)).toBe("the worksheet, made again");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [], held: false }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await rebuildItem(failed, { how: "fresh" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/lesson-queue/worksheet/again");
    expect(JSON.parse(String(init.body))).toEqual({ worksheet: "w1", prompt: { how: "fresh" } });
  });
});

describe("what names each target (PX4)", () => {
  it("sends the fields said, and leaves out the rest", () => {
    expect(targetFields({ kind: "practice", goal: "bio", conceptId: "c1", difficulty: 3 })).toEqual({ goal: "bio", concept: "c1", difficulty: 3 });
    expect(targetFields({ kind: "extension", goal: "bio", level: "expert", note: null })).toEqual({ goal: "bio", level: "expert" });
    expect(targetFields({ kind: "syllabus", subfield: "s1" })).toEqual({ subfield: "s1" });
  });

  it("asks for a subject's prompt by the subject alone", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ available: false, reason: "x", learnerName: null, noEdit: null }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await getPromptToEdit({ kind: "syllabus", subfield: "s1" }, "fresh");
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toBe("/api/prompts/syllabus?subfield=s1&start=fresh");
  });
});

describe("a subject's Try again (PX4)", () => {
  const s: StandingSubfield = { id: "s1", name: "Topology", ladder: { id: "academic", name: "Academic" }, conceptCount: 2, rungs: null, standing: null };
  const row = (failedEdit?: Parameters<typeof StandingRow>[0]["failedEdit"]) =>
    renderToStaticMarkup(
      <StandingRow s={s} ready={undefined} latest={undefined} gap={undefined} diversity={undefined} examEstimate={undefined} setUp={{ kind: "failed", message: "It failed." }} setUpEstimate={undefined} onSetUp={() => {}} failedEdit={failedEdit} onExam={() => {}} onGoal={() => {}} />,
    );

  it("has the prompt's ⌄ beside it", () => {
    const html = row();
    expect(html).toContain("Try again");
    expect(html).toContain('aria-label="Prompt for setting up Topology"');
  });

  it("after an edit that failed: Edit again and Build it fresh", () => {
    const kept = { prompt: { system: editorPieces([{ text: "Write rungs." }]), user: editorPieces([{ text: "Topology." }]) }, recordId: null };
    const html = row(kept);
    expect(html).toContain("Edit again");
    expect(html).toContain("Build it fresh");
    expect(html).not.toContain("Try again");
  });
});
