import { useState, type ReactNode } from "react";
import { LuSquare } from "react-icons/lu";

/**
 * Stop for a tutor's reply (TS1), shared by every tutor chat. Each reply gets a signal of its own, so a
 * Stop reaches only the reply it was pressed for: one pressed again, or just as the reply finished,
 * stops nothing.
 */
export class ReplyStop {
  #current: AbortController | null = null;
  readonly #afterStop: () => void;

  /** `afterStop`: called once a reply has been stopped (the question box takes the focus back). */
  constructor(afterStop: () => void = () => {}) {
    this.#afterStop = afterStop;
  }

  /** A reply starts: the signal that stops it. */
  begin(): AbortSignal {
    const controller = new AbortController();
    this.#current = controller;
    return controller.signal;
  }

  /** Stop pressed: the reply under way is stopped. */
  stop(): void {
    if (!this.#current) return;
    this.#current.abort();
    this.#current = null;
    this.#afterStop();
  }

  /** The reply finished, failed or was stopped: nothing is left to stop. */
  finish(signal: AbortSignal): void {
    if (this.#current?.signal === signal) this.#current = null;
  }
}

/** The chat's Stop, kept for as long as the chat is on the page. `afterStop` is read once, so it should only use refs. */
export function useReplyStop(afterStop?: () => void): ReplyStop {
  return useState(() => new ReplyStop(afterStop))[0];
}

/**
 * A signal that stops when either does: Stop pressed, or the page left. `release` is called when the reply ends,
 * so the page's signal, which lasts as long as the page, isn't left holding a listener for every reply.
 */
export function stopsWithEither(page: AbortSignal, reply: AbortSignal): { signal: AbortSignal; release: () => void } {
  const both = new AbortController();
  const stop = () => both.abort();
  if (page.aborted || reply.aborted) both.abort();
  page.addEventListener("abort", stop, { once: true });
  reply.addEventListener("abort", stop, { once: true });
  const release = () => {
    page.removeEventListener("abort", stop);
    reply.removeEventListener("abort", stop);
  };
  return { signal: both.signal, release };
}

/**
 * Esc in the question box while the tutor answers: the same as Stop. The key goes no further, so the desktop app's
 * find bar, which also closes on Esc, stays as it was.
 */
/**
 * In a chat box, Enter sends and Shift+Enter starts a new line; not while a word is still being composed (an IME), nor
 * from a held key. Prevents the new line when it sends.
 */
export function sendsOnEnter(e: { key: string; shiftKey: boolean; repeat: boolean; nativeEvent: { isComposing?: boolean }; preventDefault: () => void }): boolean {
  if (e.key !== "Enter" || e.shiftKey || e.repeat || e.nativeEvent.isComposing) return false;
  e.preventDefault();
  return true;
}

/**
 * Send a chat box's form as its send button would: not at all while that button is disabled (no model yet, too short)
 * or gone (Stop in its place). `requestSubmit()` alone would send past a disabled button.
 */
export function submitLikeItsButton(form: HTMLFormElement | null): void {
  const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (form && button && !button.disabled) form.requestSubmit(button);
}

export function stopOnEscape(e: { key: string; preventDefault: () => void; stopPropagation: () => void }, busy: boolean, stop: () => void): boolean {
  if (!busy || e.key !== "Escape") return false;
  e.preventDefault();
  e.stopPropagation();
  stop();
  return true;
}

/** After a Stop, the conversation as saved: true when it has more than before the question, so the turn was kept after all. */
export function keptAfterStop<T>(before: number, saved: T[] | null): saved is T[] {
  return saved !== null && saved.length > before;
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

/** Where a stopped reply would have been. (Said aloud by `StopStatus`, which is always on the page.) */
export function StoppedNote() {
  return <p className="muted tutor-stopped">Stopped</p>;
}

/** A live region that is always there, so a screen reader says "Reply stopped" when it is filled. */
export function StopStatus({ stopped }: { stopped: boolean }) {
  return (
    <span className="visually-hidden" role="status">
      {stopped ? "Reply stopped" : ""}
    </span>
  );
}
