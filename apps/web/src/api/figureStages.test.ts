import { afterEach, describe, expect, it, vi } from "vitest";
import { askGoalTutor } from "./goalTutor.ts";
import { askSpaceTutor } from "./space.ts";

// D166: the tutors that don't stream their words still say when their figure is drawn and then checked.

afterEach(() => vi.unstubAllGlobals());

/** A server-sent-events response with these events. */
function events(list: [string, unknown][]): Response {
  return new Response(list.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(""), { status: 200 });
}

describe("a figure's stages", () => {
  it("the goal's tutor, streamed: drawing, then checking, then the turn", async () => {
    let body: unknown = null;
    const turn = [{ id: 1, role: "user", text: "Draw it", proposal: null, couldNot: null, createdAt: "" }];
    vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return events([["figure", { stage: "drawing" }], ["figure", { stage: "checking" }], ["done", { messages: turn }]]);
    });
    const stages: string[] = [];
    expect(await askGoalTutor("g", "Draw it", undefined, (s) => stages.push(s))).toEqual(turn);
    expect(body).toEqual({ question: "Draw it", stream: true });
    expect(stages).toEqual(["drawing", "checking"]);
  });

  it("the goal's tutor, streamed, that fails says why", async () => {
    vi.stubGlobal("fetch", async () => events([["error", { message: "No luck." }]]));
    await expect(askGoalTutor("g", "Draw it", undefined, () => {})).rejects.toThrow("No luck.");
  });

  it("the research tutor", async () => {
    vi.stubGlobal("fetch", async () => events([["figure", { stage: "drawing" }], ["figure", { stage: "checking" }], ["done", { messages: [] }]]));
    const stages: string[] = [];
    await askSpaceTutor("g", { question: "Draw it" } as never, () => {}, undefined, () => {}, () => {}, (s) => stages.push(s));
    expect(stages).toEqual(["drawing", "checking"]);
  });
});
