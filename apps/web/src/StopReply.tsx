import { useState, type ReactNode } from "react";
import { LuSquare } from "react-icons/lu";

/**
 * Stop for a tutor's reply (TS1), shared by every tutor chat. Each reply gets a signal of its own, so a
 * Stop reaches only the reply it was pressed for: one pressed again, or just as the reply finished,
 * stops nothing.
 */
export class ReplyStop {
  #current: AbortController | null = null;

  /** A reply starts: the signal that stops it. */
  begin(): AbortSignal {
    const controller = new AbortController();
    this.#current = controller;
    return controller.signal;
  }

  /** Stop pressed: the reply under way is stopped. */
  stop(): void {
    this.#current?.abort();
    this.#current = null;
  }

  /** The reply finished, failed or was stopped: nothing is left to stop. */
  finish(signal: AbortSignal): void {
    if (this.#current?.signal === signal) this.#current = null;
  }
}

/** The chat's Stop, kept for as long as the chat is on the page. */
export function useReplyStop(): ReplyStop {
  return useState(() => new ReplyStop())[0];
}

/** A signal that stops when either does: Stop pressed, or the page left. */
export function stopsWithEither(a: AbortSignal, b: AbortSignal): AbortSignal {
  const both = new AbortController();
  if (a.aborted || b.aborted) both.abort();
  const stop = () => both.abort();
  a.addEventListener("abort", stop, { once: true });
  b.addEventListener("abort", stop, { once: true });
  return both.signal;
}

/** Esc in the question box while the tutor answers: the same as Stop. */
export function isStopKey(e: { key: string }, busy: boolean): boolean {
  return busy && e.key === "Escape";
}

/** The send button, or Stop in its place while the tutor answers. */
export function SendOrStop({ busy, onStop, className = "btn", children }: { busy: boolean; onStop: () => void; /** Stop's look, as the send button's. */ className?: string; /** The send button. */ children: ReactNode }) {
  if (!busy) return <>{children}</>;
  // Stop appears where Send was: the second click of a double click on Send isn't a Stop.
  const stopOnClick = (e: { detail: number }) => {
    if (e.detail > 1) return;
    onStop();
  };
  return (
    <button type="button" className={`${className} stop-reply`} aria-label="Stop the reply" title="Stop the reply (Esc)" onClick={stopOnClick}>
      <LuSquare aria-hidden="true" />
    </button>
  );
}

/** Where a stopped reply would have been. */
export function StoppedNote() {
  return (
    <p className="muted tutor-stopped" role="status">
      Stopped
    </p>
  );
}
