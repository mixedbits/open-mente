import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "./api.ts";
import { AskedBubble } from "./SpaceTutor.tsx";
import { isStopKey, ReplyStop, SendOrStop, StoppedNote, stopsWithEither } from "./StopReply.tsx";
import { TutorDrawer, withoutStopped, type TutorMessage } from "./TutorDrawer.tsx";

// Stop for a tutor's reply (TS1): the button that takes Send's place, the request it stops, and what the chat shows after.

afterEach(() => vi.unstubAllGlobals());

const SEND = <button type="submit" className="btn">Ask</button>;

/** What SendOrStop returned: Stop when it is a button with Stop's name. */
const stopOf = (node: unknown) => node as ReactElement<{ "aria-label"?: string; onClick: (e: { detail: number }) => void }>;

describe("Stop in Send's place", () => {
  it("shows the send button while nothing is being answered, and Stop, a square, while the tutor answers", () => {
    const onStop = vi.fn();
    expect(renderToStaticMarkup(<SendOrStop busy={false} onStop={onStop}>{SEND}</SendOrStop>)).toBe('<button type="submit" class="btn">Ask</button>');
    const html = renderToStaticMarkup(<SendOrStop busy onStop={onStop} className="btn small">{SEND}</SendOrStop>);
    expect(html).toContain('aria-label="Stop the reply"');
    expect(html).toContain('class="btn small stop-reply"');
    expect(html).toContain('type="button"'); // not a submit: it never sends the question again
    expect(html).toContain("<svg");
    expect(html).not.toContain("Ask");
  });

  it("stops when pressed, but not on the second click of a double click on Send", () => {
    const onStop = vi.fn();
    const stop = stopOf(SendOrStop({ busy: true, onStop, children: SEND }));
    expect(isValidElement(stop) && stop.props["aria-label"]).toBe("Stop the reply");
    stop.props.onClick({ detail: 2 });
    expect(onStop).not.toHaveBeenCalled();
    stop.props.onClick({ detail: 1 });
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("Esc in the question box stops, only while the tutor answers", () => {
    expect(isStopKey({ key: "Escape" }, true)).toBe(true);
    expect(isStopKey({ key: "Escape" }, false)).toBe(false);
    expect(isStopKey({ key: "Enter" }, true)).toBe(false);
  });
});

describe("what a Stop stops", () => {
  it("stops the reply under way, once; a second press, or one after the reply finished, stops nothing", () => {
    const stop = new ReplyStop();
    const first = stop.begin();
    stop.stop();
    expect(first.aborted).toBe(true);
    stop.stop(); // a double click: nothing more

    const second = stop.begin();
    expect(second.aborted).toBe(false); // each reply has its own
    stop.finish(second);
    stop.stop(); // pressed just as the reply finished
    expect(second.aborted).toBe(false);

    // A stopped reply's end doesn't free the reply after it from Stop.
    const third = stop.begin();
    stop.finish(first);
    stop.stop();
    expect(third.aborted).toBe(true);
  });

  it("a reply stops with Stop or when the page is left, whichever comes first", () => {
    const leaving = new AbortController();
    const pressed = new AbortController();
    const both = stopsWithEither(leaving.signal, pressed.signal);
    expect(both.aborted).toBe(false);
    pressed.abort();
    expect(both.aborted).toBe(true);
    const left = new AbortController();
    left.abort();
    expect(stopsWithEither(left.signal, new AbortController().signal).aborted).toBe(true);
  });
});

/** A fetch that answers with a stream that never ends, and fails as a browser's does when its signal aborts. */
function hangingFetch(seen: (AbortSignal | undefined)[]) {
  return async (_path: string, init: RequestInit = {}) => {
    seen.push(init.signal ?? undefined);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"The first"}\n\n'));
        init.signal?.addEventListener("abort", () => controller.error(new DOMException("The user aborted a request.", "AbortError")));
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
}

describe("each tutor's request is stopped by its signal", () => {
  const cases: [string, (signal: AbortSignal) => Promise<unknown>][] = [
    ["the lesson's tutor", (signal) => api.askTutor("s1", "Why?", () => {}, signal)],
    ["the tutor beside practice and beside a check", (signal) => api.askPracticeTutor("g", { question: "Why?", quote: null, problem: false, conceptId: null, history: [] }, () => {}, signal)],
    ["the advisor", (signal) => api.askAdvisor("What next?", () => {}, signal)],
    ["the research tutor", (signal) => api.askSpaceTutor("g", { question: "Why?" }, () => {}, signal)],
  ];
  for (const [who, ask] of cases) {
    it(who, async () => {
      const seen: (AbortSignal | undefined)[] = [];
      vi.stubGlobal("fetch", hangingFetch(seen));
      const stop = new AbortController();
      const asked = ask(stop.signal);
      await vi.waitFor(() => expect(seen).toHaveLength(1));
      expect(seen[0]).toBe(stop.signal);
      stop.abort();
      await expect(asked).rejects.toThrow(/abort/i);
    });
  }

  it("the goal's tutor, asked without streaming", async () => {
    let seen: AbortSignal | undefined;
    vi.stubGlobal("fetch", (_path: string, init: RequestInit) => {
      seen = init.signal ?? undefined;
      return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("The user aborted a request.", "AbortError"))));
    });
    const stop = new AbortController();
    const asked = api.askGoalTutor("g", "Why this order?", stop.signal);
    expect(seen).toBe(stop.signal);
    stop.abort();
    await expect(asked).rejects.toThrow(/abort/i);
  });

  it("a reply that had finished when Stop was pressed stands", async () => {
    vi.stubGlobal("fetch", async (_path: string, init: RequestInit = {}) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"All of it."}\n\nevent: done\ndata: {}\n\n'));
          init.signal?.addEventListener("abort", () => controller.error(new DOMException("The user aborted a request.", "AbortError")));
        },
      });
      return new Response(body, { status: 200 });
    });
    const stop = new AbortController();
    let said = "";
    const asked = api.askTutor("s1", "Why?", (d) => {
      said += d;
      stop.abort(); // pressed as the last words arrived
    }, stop.signal);
    await expect(asked).resolves.toBeUndefined();
    expect(said).toBe("All of it.");
  });
});

describe("what a chat shows once stopped", () => {
  const asked: TutorMessage = { role: "user", text: "Why multiply?", ts: "" };
  const stopped: TutorMessage = { role: "assistant", text: "", ts: "", stopped: true };
  const props = { send: async () => {}, slug: "g", onGoalStarted: () => {}, onOpenGoal: () => {}, open: true, onClose: () => {}, quote: null, onClearQuote: () => {}, onRestoreQuote: () => {} };

  it("a tutor's panel (lesson, practice, check, advisor): the question stays, and Stopped where its reply would be", () => {
    const html = renderToStaticMarkup(<TutorDrawer {...props} initial={[asked, stopped]} />);
    expect(html).toContain("Why multiply?");
    expect(html).toContain('<p class="muted tutor-stopped" role="status">Stopped</p>');
    expect(html).not.toContain("Thinking");
    // Nothing is being answered: Send is back.
    expect(html).toContain(">Send</button>");
    expect(html).not.toContain("Stop the reply");
  });

  it("a stopped turn isn't part of the conversation the tutor is told, and goes when the next question is asked", () => {
    const before: TutorMessage[] = [{ role: "user", text: "Hi", ts: "" }, { role: "assistant", text: "Hello.", ts: "" }];
    expect(withoutStopped([...before, asked, stopped])).toEqual(before);
    expect(withoutStopped(before)).toBe(before);
  });

  it("the research tutor and the goal's tutor: the question as it was asked, then Stopped", () => {
    expect(renderToStaticMarkup(<AskedBubble asked={{ text: "What does it say?", quote: "a passage" }} />)).toBe('<div class="bubble user"><blockquote>a passage</blockquote>What does it say?</div>');
    expect(renderToStaticMarkup(<StoppedNote />)).toContain(">Stopped</p>");
  });
});
