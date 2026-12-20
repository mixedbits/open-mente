/**
 * The figures' drawing, one at a time (FE4): each in a task of its own, when the page is idle (or soon, if it never
 * is), so several figures coming into view together don't hold the page for the sum of them.
 */
let queue: Promise<void> = Promise.resolve();

/** A task of its own, when the page is next idle (within a fifth of a second). */
function idle(): Promise<void> {
  return new Promise((go) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => go(), { timeout: 200 });
    else setTimeout(go, 0);
  });
}

/** Does some figure work in its turn: after the work queued before it, each in a task of its own. */
export function inTurn(work: () => void): void {
  queue = queue.then(idle).then(work).catch(() => {});
}
