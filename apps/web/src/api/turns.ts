import { readEvents } from "./http.ts";

/**
 * A tutor's turn as the gateway runs it (JB1): a question, or a change it makes, run to the end whether or not this page
 * is still there. Only Stop ends one early. A page that comes back is told of the one under way, or of the last when it
 * failed.
 */
export interface TutorTurnView {
  id: number;
  state: "queued" | "running" | "failed";
  /** A question, or a change a reply offered (**Make this change**). */
  kind: "reply" | "change";
  /** The question as the conversation shows it, or the change asked for. */
  asked: string;
  quote: string | null;
  /** The copy the passage asked about is from (a research space's). */
  sourceId: number | null;
  /** A change a reply offered: that reply. */
  messageId: number | null;
  /** Its change is being made. */
  changing: boolean;
  error: string | null;
  /** What it spent: dollars (null when no call was priced) and tokens. */
  spent: { costUsd: number | null; tokens: number; calls: number };
}

/** Which turn Stop stops: the one asked with this key (its id may not be known yet), or the one followed by its id. */
export type StopWhich = { key: string } | { turn: number };

/** The page's own name for a turn it asks, sent with it, so Stop names that turn and no other (JB1). */
export function newTurnKey(): string {
  return crypto.randomUUID();
}

/** What the turn's stream says when it was stopped (from another window) before it finished. */
export const STOPPED_ELSEWHERE = "The reply was stopped.";

/** How a turn followed to its end ended. */
export type TurnEnd = { ended: "done"; data: unknown } | { ended: "error"; message: string } | { ended: "stopped" };

/**
 * Stop pressed (the reply's signal aborted): the gateway is told, so it stops the turn (JB1). Leaving the page doesn't
 * abort this signal, so it tells the gateway nothing. Returns what to call once the reply has ended.
 */
export function stopOnAbort(signal: AbortSignal | undefined, stop: () => Promise<unknown>): () => void {
  if (!signal) return () => {};
  const tell = () => void stop().catch(() => {});
  if (signal.aborted) tell();
  signal.addEventListener("abort", tell, { once: true });
  return () => signal.removeEventListener("abort", tell);
}

/**
 * Follow a turn the page came back to: its events so far, then the rest, each passed to `onEvent`, until it ends.
 * `signal`: Stop, told to the gateway with `stop` (as for a turn asked here).
 */
export async function followTurn(path: string, onEvent: (name: string, data: unknown) => void, stop: (which: StopWhich) => Promise<unknown>, turnId: number, signal?: AbortSignal): Promise<TurnEnd> {
  const release = stopOnAbort(signal, () => stop({ turn: turnId }));
  try {
    const res = await fetch(path, signal ? { signal } : {});
    let end: TurnEnd = { ended: "stopped" };
    await readEvents(res, (name, data) => {
      if (name === "done") end = { ended: "done", data };
      else if (name === "error") end = { ended: "error", message: (data as { message: string }).message };
      else if (name === "stopped") end = { ended: "stopped" };
      else onEvent(name, data);
    });
    return end;
  } finally {
    release();
  }
}

/** What a turn that failed spent, as said beside it: "$0.21 spent", "About 1,200 tokens used", or that nothing was. */
export function spentText(spent: TutorTurnView["spent"]): string {
  if (spent.calls === 0) return "Nothing was spent.";
  if (spent.costUsd !== null) return `$${spent.costUsd < 0.01 ? spent.costUsd.toFixed(4) : spent.costUsd.toFixed(2)} spent.`;
  return `About ${spent.tokens.toLocaleString("en-US")} tokens used.`;
}
