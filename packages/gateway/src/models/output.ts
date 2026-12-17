import { AsyncLocalStorage } from "node:async_hooks";
import type { Context } from "@openclaw/ai";
import { currentUsageScope } from "../usage/scope.ts";

/**
 * What a queue item's model calls wrote, as they wrote it (QO1): kept in memory for the debugging view on the Queue
 * page, never saved. Past this many characters (the prompts counted too) an item's record lets go of its oldest calls
 * first, then of the start of the call being written.
 */
export const OUTPUT_CAP = 200_000;

/** The most of one call's prompt that is kept (QO3): past it, the middle is left out, its start and end kept. */
export const PROMPT_CAP = 50_000;

/** One message a call was sent: who it is from ("user", "assistant"…) and its text, an image as "[image]". */
export interface OutputMessage {
  role: string;
  text: string;
}

/** What a call was sent (QO3): the system prompt and the messages. */
export interface OutputPrompt {
  system: string;
  messages: OutputMessage[];
}

const NO_PROMPT: OutputPrompt = { system: "", messages: [] };

export type OutputCallState = "writing" | "done" | "failed" | "cancelled";

/** One model call of an item's build. */
export interface OutputCall {
  /** Counted from 1 in the record: the events below say which call they are about by it. */
  id: number;
  /** What the call is for (the usage ledger's purpose: "lesson", "checks", "plan"…), when it was said. */
  purpose: string | null;
  /** The model, as provider/model. */
  model: string;
  startedAt: string;
  /** What it was sent. */
  prompt: OutputPrompt;
  /** What the model wrote while thinking, when it is sent as text. */
  thinking: string;
  text: string;
  state: OutputCallState;
  /** Why it failed. */
  message: string | null;
}

/** What a record holds now. `trimmed`: earlier text was let go of (the cap). `ended`: the build is over. */
export interface OutputSnapshot {
  calls: OutputCall[];
  trimmed: boolean;
  ended: boolean;
}

/** What is added to a record, as it is added. */
export type OutputEvent =
  | { type: "call"; call: OutputCall }
  | { type: "delta"; call: number; text: string; thinking: boolean }
  | { type: "call-end"; call: number; state: OutputCallState; message: string | null }
  | { type: "end" };

export type OutputListener = (e: OutputEvent) => void;

/** The size of a prompt's text: the system prompt and every message's. */
function promptSize(prompt: OutputPrompt): number {
  let size = prompt.system.length;
  for (const m of prompt.messages) size += m.text.length;
  return size;
}

/** The size of a call's text, its prompt and thinking included. */
function sizeOf(call: OutputCall): number {
  return promptSize(call.prompt) + call.thinking.length + call.text.length;
}

/**
 * A prompt kept to PROMPT_CAP. Its text is read as one (the system prompt, then each message in turn) and the middle
 * of that is left out, with a marker saying how much where the cut starts; a message left out whole is dropped.
 */
function cutPrompt(prompt: OutputPrompt): OutputPrompt {
  const size = promptSize(prompt);
  if (size <= PROMPT_CAP) return prompt;
  const leftOut = size - PROMPT_CAP;
  const from = Math.floor(PROMPT_CAP / 2);
  const to = from + leftOut;
  const marker = `\n… ${leftOut} characters left out …\n`;
  let at = 0;
  let marked = false;
  /** What is kept of the next piece of text, at `at` in the prompt. */
  const keep = (text: string): string => {
    const start = at;
    at += text.length;
    if (at <= from || start >= to) return text;
    const head = text.slice(0, Math.max(0, from - start));
    const tail = text.slice(Math.min(text.length, to - start));
    if (marked) return head + tail;
    marked = true;
    return head + marker + tail;
  };
  const system = keep(prompt.system);
  const messages: OutputMessage[] = [];
  for (const m of prompt.messages) {
    const text = keep(m.text);
    if (text) messages.push({ role: m.role, text });
  }
  return { system, messages };
}

/** A message's content as text: each text part, an image as "[image]"; anything else (thinking, tool calls) left out. */
export function messageText(content: Context["messages"][number]["content"]): string {
  if (typeof content === "string") return content;
  const parts: string[] = [];
  for (const part of content) {
    if (part.type === "text") parts.push(part.text);
    else if (part.type === "image") parts.push("[image]");
  }
  return parts.join("\n");
}

/** What a call is sent, as the record keeps it. */
function promptOf(context: Context): OutputPrompt {
  const messages = context.messages.map((m) => ({ role: m.role, text: messageText(m.content) }));
  return cutPrompt({ system: context.systemPrompt ?? "", messages });
}

/** What one queue item's build wrote, call by call. */
export class OutputRecord {
  readonly #calls: OutputCall[] = [];
  readonly #listeners = new Set<OutputListener>();
  #nextId = 1;
  #size = 0;
  #trimmed = false;
  #ended = false;

  get ended(): boolean {
    return this.#ended;
  }

  snapshot(): OutputSnapshot {
    return { calls: this.#calls.map((c) => ({ ...c })), trimmed: this.#trimmed, ended: this.#ended };
  }

  /** Hear what is added from now on, until the build ends. Returns how to stop listening. */
  listen(listener: OutputListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** A model call starts. Returns its id, or null when the build is over (nothing more is kept). */
  startCall(purpose: string | null, model: string, prompt: OutputPrompt = NO_PROMPT): number | null {
    if (this.#ended) return null;
    const call: OutputCall = { id: this.#nextId++, purpose, model, startedAt: new Date().toISOString(), prompt, thinking: "", text: "", state: "writing", message: null };
    this.#calls.push(call);
    this.#size += promptSize(prompt);
    this.#trim();
    this.#emit({ type: "call", call: { ...call } });
    return call.id;
  }

  append(id: number, text: string, thinking: boolean): void {
    const call = this.#find(id);
    if (!call || this.#ended) return;
    if (thinking) call.thinking += text;
    else call.text += text;
    this.#size += text.length;
    this.#trim();
    this.#emit({ type: "delta", call: id, text, thinking });
  }

  endCall(id: number, state: OutputCallState, message: string | null): void {
    const call = this.#find(id);
    if (!call || this.#ended) return;
    call.state = state;
    call.message = message;
    this.#emit({ type: "call-end", call: id, state, message });
  }

  /** The build is over: listeners are told, then let go of. */
  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#emit({ type: "end" });
    this.#listeners.clear();
  }

  #find(id: number): OutputCall | undefined {
    return this.#calls.find((c) => c.id === id);
  }

  /**
   * Keep to the cap: the oldest calls go first; then the start of the last one, its thinking before its text. Its
   * prompt stays: it is kept to PROMPT_CAP, well under the cap.
   */
  #trim(): void {
    while (this.#size > OUTPUT_CAP && this.#calls.length > 1) {
      const oldest = this.#calls.shift()!;
      this.#size -= sizeOf(oldest);
      this.#trimmed = true;
    }
    if (this.#size <= OUTPUT_CAP) return;
    // Only the call being written is left.
    const call = this.#calls[0]!;
    const fromThinking = Math.min(this.#size - OUTPUT_CAP, call.thinking.length);
    call.thinking = call.thinking.slice(fromThinking);
    this.#size -= fromThinking;
    const fromText = this.#size - OUTPUT_CAP;
    if (fromText > 0) {
      call.text = call.text.slice(fromText);
      this.#size -= fromText;
    }
    this.#trimmed = true;
  }

  #emit(e: OutputEvent): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener(e);
      } catch {
        // A page that went away: what it missed doesn't matter to the build.
      }
    }
  }
}

const storage = new AsyncLocalStorage<OutputRecord>();

/** Run `fn` with every model call made inside it written into `record`. */
export function withOutput<T>(record: OutputRecord, fn: () => T): T {
  return storage.run(record, fn);
}

/** One model call's part of a record, for `streamText`. Never throws: keeping the record can't break a build. */
export interface CallOutput {
  text(delta: string): void;
  thinking(delta: string): void;
  /** How the call ended, as the usage ledger says it; `message`: why it failed. */
  end(status: "ok" | "error" | "cancelled", message: string | null): void;
}

/** A call's end, as the record keeps it: the message only for one that failed. */
function endCall(record: OutputRecord, id: number, status: "ok" | "error" | "cancelled", message: string | null): void {
  if (status === "ok") record.endCall(id, "done", null);
  else if (status === "cancelled") record.endCall(id, "cancelled", null);
  else record.endCall(id, "failed", message);
}

/** Runs a step of keeping the record, saying (not throwing) if it failed. */
function safely(step: () => void): void {
  try {
    step();
  } catch (err) {
    console.error(`[output] couldn't keep a model call's output: ${(err as Error).message}`);
  }
}

/** Where the model call starting now writes its output, or null when it is made outside a queue item's build. */
export function outputFor(model: string, context: Context): CallOutput | null {
  const record = storage.getStore();
  if (!record) return null;
  let id: number | null = null;
  safely(() => {
    id = record.startCall(currentUsageScope().purpose ?? null, model, promptOf(context));
  });
  if (id === null) return null;
  const callId: number = id;
  return {
    text: (delta) => safely(() => record.append(callId, delta, false)),
    thinking: (delta) => safely(() => record.append(callId, delta, true)),
    end: (status, message) => safely(() => endCall(record, callId, status, message)),
  };
}
