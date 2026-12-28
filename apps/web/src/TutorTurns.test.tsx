import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "./api.ts";
import type { Goal, TutorTurnView } from "./api.ts";
import { atWorkText } from "./app/AppShell.tsx";
import { lessonRejoin } from "./session/lessonRejoin.ts";
import { asksForDocument, readingStatus } from "./SpaceTutor.tsx";
import { TurnFailed, WAITING_TEXT } from "./TurnFailed.tsx";

// JB1: a tutor's turn is the gateway's. Leaving the page stops nothing; Stop tells the gateway. A page that comes back
// follows the turn under way to its end, or says how the last one failed, with what it spent and a way to try again.

afterEach(() => vi.unstubAllGlobals());

/** A server-sent-event body of these events, all at once. */
const sse = (events: [string, unknown][]) => events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("");

/** A fetch that records each request, answers a stream with `events` (one that hangs until aborted when none), and anything else with `{}`. */
function recordingFetch(requests: { path: string; method: string; body?: unknown }[], events: [string, unknown][] | null) {
  return async (path: string, init: RequestInit = {}) => {
    requests.push({ path, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (path.endsWith("/stop")) return new Response(JSON.stringify({ stopped: 1 }), { status: 200 });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sse(events ?? [["turn", { id: 7 }]])));
        if (events) controller.close();
        init.signal?.addEventListener("abort", () => controller.error(new DOMException("The user aborted a request.", "AbortError")));
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
}

describe("Stop tells the gateway; leaving the page doesn't", () => {
  const cases: [string, (signal: AbortSignal) => Promise<unknown>, string][] = [
    ["the research tutor", (signal) => api.askSpaceTutor("paper", { question: "Keep only the English" }, () => {}, signal), "/api/goals/paper/space/tutor/stop"],
    ["the lesson's tutor", (signal) => api.askTutor("s1", "Add an example", () => {}, signal), "/api/sessions/s1/ask/stop"],
    ["a change offered under a reply", (signal) => api.makeReplyChange("paper", 4, { sourceId: 1, at: null, scope: "the whole copy", calls: 1, copies: 1 }, signal), "/api/goals/paper/space/tutor/stop"],
  ];
  for (const [who, ask, stopPath] of cases) {
    it(who, async () => {
      const requests: { path: string; method: string; body?: unknown }[] = [];
      vi.stubGlobal("fetch", recordingFetch(requests, null));
      const stop = new AbortController();
      const asked = ask(stop.signal).catch(() => null);
      await vi.waitFor(() => expect(requests).toHaveLength(1));
      stop.abort();
      await asked;
      await vi.waitFor(() => expect(requests.map((r) => `${r.method} ${r.path}`)).toContain(`POST ${stopPath}`));
      // It names the turn it stops by the key sent with it, so a question asked just after goes on.
      const key = (requests[0]!.body as { key: string }).key;
      expect(key).toMatch(/\w{8}/);
      expect(requests.find((r) => r.path === stopPath)!.body).toEqual({ key });
    });
  }

  it("a reply that ends without Stop says nothing to the gateway, and a later abort of its signal says nothing either", async () => {
    const requests: { path: string; method: string }[] = [];
    vi.stubGlobal("fetch", recordingFetch(requests, [["turn", { id: 7 }], ["delta", { text: "All of it." }], ["done", {}]]));
    const signal = new AbortController();
    await api.askTutor("s1", "Why?", () => {}, signal.signal);
    signal.abort();
    await new Promise((r) => setTimeout(r, 5));
    expect(requests.map((r) => r.path)).toEqual(["/api/sessions/s1/ask"]);
  });

  it("a turn stopped from another window is no reply: it fails, so the question goes back in the box", async () => {
    vi.stubGlobal("fetch", recordingFetch([], [["turn", { id: 7 }], ["stopped", {}]]));
    await expect(api.askTutor("s1", "Why?", () => {})).rejects.toThrow("The reply was stopped.");
    vi.stubGlobal("fetch", recordingFetch([], [["turn", { id: 7 }], ["stopped", {}]]));
    await expect(api.askSpaceTutor("paper", { question: "Why?" }, () => {})).rejects.toThrow("The reply was stopped.");
  });

  it("Stop on a turn followed back names it by its id", async () => {
    const requests: { path: string; method: string; body?: unknown }[] = [];
    vi.stubGlobal("fetch", recordingFetch(requests, null));
    const stop = new AbortController();
    const followed = api.followSpaceTurn("paper", 12, { onSentence: () => {}, onChanging: () => {}, onQueued: () => {} }, stop.signal).catch(() => null);
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    stop.abort();
    await followed;
    await vi.waitFor(() => expect(requests.find((r) => r.path.endsWith("/stop"))?.body).toEqual({ turn: 12 }));
  });

  it("a second request is told it waits for the first", async () => {
    vi.stubGlobal("fetch", recordingFetch([], [["turn", { id: 8 }], ["queued", { message: "…" }], ["sentence", { sentence: { text: "Done.", quote: null, sourceId: null, title: null, where: null } }], ["done", { messages: [] }]]));
    const queued = vi.fn();
    await api.askSpaceTutor("paper", { question: "Drop the sidebar" }, () => {}, undefined, () => {}, queued);
    expect(queued).toHaveBeenCalledTimes(1);
    expect(readingStatus(false, false, true)).toBe(WAITING_TEXT);
    expect(readingStatus(false, true, false)).toBe("Changing your copy");
    expect(readingStatus(true, false, false, "writing")).toBe("Writing the document");
    expect(readingStatus(true, false, false, "saved")).toBe("Saving the document");
    expect(asksForDocument("Create a doc that explains write-ahead logs")).toBe(true);
    expect(asksForDocument("What does the document say about logs?")).toBe(false);
  });
});

describe("coming back to a turn under way", () => {
  it("the research tutor's turn: what it said so far, then the rest, then its end", async () => {
    const requests: { path: string; method: string }[] = [];
    const sentence = { text: "I'll keep only the English.", quote: null, sourceId: null, title: null, where: null };
    vi.stubGlobal("fetch", recordingFetch(requests, [["turn", { id: 3 }], ["sentence", { sentence }], ["changing", {}], ["done", { messages: [] }]]));
    const said: string[] = [];
    const changing = vi.fn();
    const end = await api.followSpaceTurn("paper", 3, { onSentence: (s) => said.push(s.text), onChanging: changing, onQueued: () => {} });
    expect(requests[0]!.path).toBe("/api/goals/paper/space/tutor/turns/3");
    expect(said).toEqual(["I'll keep only the English."]);
    expect(changing).toHaveBeenCalled();
    expect(end).toEqual({ ended: "done", data: { messages: [] } });
  });

  it("the lesson's turn: its words and the change it made, with the lesson as it is now", async () => {
    const session = { id: "s1" } as unknown as api.SessionView;
    vi.stubGlobal("fetch", recordingFetch([], [["turn", { id: 5 }], ["delta", { text: "Added one." }], ["changing", {}], ["change", { version: { n: 2, summary: "Another worked example" }, session }], ["done", {}]]));
    const changed = vi.fn();
    let words = "";
    const showing = { onChecking: () => {}, onChanging: () => {}, onQueued: () => {}, signal: new AbortController().signal };
    const followed = await lessonRejoin("s1", changed, async () => null).follow(5, (d) => (words += d), showing);
    expect(words).toBe("Added one.");
    expect(followed).toEqual({ end: { ended: "done", data: {} }, change: { n: 2, summary: "Another worked example" } });
    expect(changed).toHaveBeenCalledWith(session);
  });

  it("a lesson's turn that ended before the panel listened: the lesson is read again, with its change", async () => {
    const kept = { id: "s1" } as unknown as api.SessionView;
    vi.stubGlobal("fetch", recordingFetch([], [["done", {}]]));
    const changed = vi.fn();
    const showing = { onChecking: () => {}, onChanging: () => {}, onQueued: () => {}, signal: new AbortController().signal };
    const followed = await lessonRejoin("s1", changed, async () => kept).follow(5, () => {}, showing);
    expect(followed).toEqual({ end: { ended: "done", data: {} } });
    expect(changed).toHaveBeenCalledWith(kept);
  });

  it("one that failed or was stopped while away ends so", async () => {
    vi.stubGlobal("fetch", recordingFetch([], [["turn", { id: 3 }], ["error", { message: "The app was closed before this finished, so nothing was changed." }]]));
    expect(await api.followSpaceTurn("paper", 3, { onSentence: () => {}, onChanging: () => {}, onQueued: () => {} })).toEqual({ ended: "error", message: "The app was closed before this finished, so nothing was changed." });
    vi.stubGlobal("fetch", recordingFetch([], [["stopped", {}]]));
    expect(await api.followSpaceTurn("paper", 3, { onSentence: () => {}, onChanging: () => {}, onQueued: () => {} })).toEqual({ ended: "stopped" });
  });
});

describe("a turn that failed", () => {
  const failed: TutorTurnView = { id: 3, state: "failed", kind: "reply", asked: "keep only the English", quote: null, sourceId: null, messageId: null, changing: true, error: "The app was closed before this finished, so nothing was changed.", spent: { costUsd: 0.2134, tokens: 74_127, calls: 1 } };

  it("says plainly what wasn't done, why, what it spent, and offers to ask it again", () => {
    const html = renderToStaticMarkup(<TurnFailed turn={failed} onAgain={() => {}} />);
    expect(html).toContain("“keep only the English” wasn&#x27;t finished: The app was closed before this finished, so nothing was changed. $0.21 spent.");
    expect(html).toContain('role="alert"');
    expect(html).toContain(">Ask it again</button>");
  });

  it("a change offered under a reply is offered there again", () => {
    const html = renderToStaticMarkup(<TurnFailed turn={{ ...failed, kind: "change", messageId: 9 }} onAgain={() => {}} />);
    expect(html).toContain("The change “keep only the English” wasn&#x27;t made");
    expect(html).toContain("Press Make this change under the reply to try again.");
    expect(html).not.toContain("Ask it again");
  });

  it("what it spent: dollars, tokens where nothing was priced, or nothing", () => {
    expect(api.spentText({ costUsd: 0.004, tokens: 900, calls: 1 })).toBe("$0.0040 spent.");
    expect(api.spentText({ costUsd: null, tokens: 1200, calls: 1 })).toBe("About 1,200 tokens used.");
    expect(api.spentText({ costUsd: null, tokens: 0, calls: 0 })).toBe("Nothing was spent.");
  });
});

describe("the sidebar while a tutor is at work", () => {
  const space = { slug: "paper", space: true } as Goal;
  const goal = { slug: "calculus", space: false } as Goal;

  it("says the copy or a lesson is being changed, or that the tutor is answering", () => {
    expect(atWorkText(space, { goal: "paper", changing: true })).toBe("Changing your copy…");
    expect(atWorkText(goal, { goal: "calculus", changing: true })).toBe("Changing a lesson…");
    expect(atWorkText(goal, { goal: "calculus", changing: false })).toBe("The tutor is answering…");
  });
});
