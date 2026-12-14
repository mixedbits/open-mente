import { describe, expect, it } from "vitest";
import type { LessonQueueView, QueueItem } from "./api.ts";
import { dismissalsKept, dismissalsWithout, queueTitle, toastItem } from "./LessonQueue.tsx";

/** A queued lesson, queued at the given second. */
const item = (id: string, state: QueueItem["state"], second: number): QueueItem => ({
  id,
  goalSlug: "g",
  goalStatement: "G",
  learnerId: "l",
  learnerName: null,
  conceptId: id,
  conceptTitle: id,
  context: null,
  state,
  stage: null,
  message: null,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString(),
});
const view = (...items: QueueItem[]): LessonQueueView => ({ items, held: false });
const none = new Map<string, QueueItem["state"]>();

describe("which queued item the toast is about", () => {
  it("is the item queued last, not the one being built", () => {
    const queue = view(item("first", "building", 1), item("second", "waiting", 2), item("third", "waiting", 3));
    expect(toastItem(queue, none)?.id).toBe("third");
  });

  it("is the item queued last even when it sits first in the queue (practice goes ahead of waiting lessons)", () => {
    const queue = view(item("practice", "waiting", 5), item("lesson", "building", 1));
    expect(toastItem(queue, none)?.id).toBe("practice");
  });

  it("is one that failed or is ready before any still under way, a failed one first", () => {
    const queue = view(item("ready", "ready", 1), item("failed", "failed", 2), item("new", "waiting", 3));
    expect(toastItem(queue, none)?.id).toBe("failed");
    expect(toastItem(view(item("ready", "ready", 1), item("new", "waiting", 3)), none)?.id).toBe("ready");
  });

  it("leaves out an item dismissed in the state it is in, and shows the one queued before it", () => {
    const queue = view(item("first", "building", 1), item("second", "waiting", 2));
    expect(toastItem(queue, new Map([["second", "waiting"]]))?.id).toBe("first");
    // Dismissed while waiting, it stays away while it is built...
    const building = view(item("first", "ready", 1), item("second", "building", 2));
    expect(toastItem(building, new Map<string, QueueItem["state"]>([["second", "waiting"], ["first", "ready"]]))).toBeNull();
    // ...and is shown again once it is ready.
    const later = view(item("first", "building", 1), item("second", "ready", 2));
    expect(toastItem(later, new Map([["second", "waiting"]]))?.id).toBe("second");
  });

  it("is nothing when the queue is empty or all of it is dismissed", () => {
    expect(toastItem(null, none)).toBeNull();
    expect(toastItem(view(), none)).toBeNull();
    expect(toastItem(view(item("only", "waiting", 1)), new Map([["only", "waiting"]]))).toBeNull();
  });

  it("keeps an item dismissed while it is built when it goes back to waiting (the models changed)", () => {
    const dismissed = new Map<string, QueueItem["state"]>([["only", "building"]]);
    expect(toastItem(view(item("only", "waiting", 1)), dismissed)).toBeNull();
  });

  it("shows a failed or ready item though another failed one was dismissed", () => {
    const queue = view(item("old", "failed", 1), item("new", "failed", 2), item("done", "ready", 3));
    expect(toastItem(queue, new Map([["old", "failed"]]))?.id).toBe("new");
    expect(toastItem(queue, new Map<string, QueueItem["state"]>([["old", "failed"], ["new", "failed"]]))?.id).toBe("done");
  });

  it("is the later one in the queue when two were queued at the same moment or the time isn't known", () => {
    expect(toastItem(view(item("a", "waiting", 1), item("b", "waiting", 1)), none)?.id).toBe("b");
    const untimed = (id: string): QueueItem => ({ ...item(id, "waiting", 1), createdAt: undefined });
    expect(toastItem(view(untimed("a"), untimed("b")), none)?.id).toBe("b");
  });
});

describe("which dismissals still hold as the queue changes", () => {
  it("shows a failure again when an item dismissed as failed is tried again and fails again", () => {
    let dismissed: ReadonlyMap<string, QueueItem["state"]> = new Map([["a", "failed"]]);
    // Tried again: it waits, then is built. The dismissal is about the first failure, and is forgotten.
    const retried = view(item("a", "waiting", 1));
    dismissed = dismissalsKept(dismissed, retried);
    expect(dismissed.size).toBe(0);
    const failedAgain = view(item("a", "failed", 1));
    dismissed = dismissalsKept(dismissed, failedAgain);
    expect(toastItem(failedAgain, dismissed)?.id).toBe("a");
  });

  it("keeps a dismissal while its item is as it was, or is still under way", () => {
    const dismissed = new Map<string, QueueItem["state"]>([["failed", "failed"], ["going", "waiting"]]);
    const queue = view(item("failed", "failed", 1), item("going", "building", 2));
    expect(dismissalsKept(dismissed, queue)).toBe(dismissed);
  });

  it("forgets the dismissal of an item that is gone", () => {
    const dismissed = new Map<string, QueueItem["state"]>([["gone", "ready"]]);
    expect(dismissalsKept(dismissed, view()).size).toBe(0);
  });
});

describe("what a queue item is called", () => {
  const lesson = (state: QueueItem["state"]): QueueItem => item("lesson", state, 1);
  const practice = (state: QueueItem["state"]): QueueItem => ({ ...item("practice", state, 1), kind: "practice" });
  const roadmap = (state: QueueItem["state"]): QueueItem => ({ ...item("plan", state, 1), kind: "plan", conceptId: null, conceptTitle: null });

  it("follows one pattern for a lesson, practice problems and a roadmap, in every state", () => {
    expect([lesson("waiting"), practice("waiting"), roadmap("waiting")].map(queueTitle)).toEqual(["Lesson queued", "Practice problems queued", "Roadmap queued"]);
    expect([lesson("building"), practice("building"), roadmap("building")].map(queueTitle)).toEqual(["Building your lesson", "Making your practice problems", "Building your roadmap"]);
    expect([lesson("ready"), practice("ready"), roadmap("ready")].map(queueTitle)).toEqual(["Your lesson is ready", "Your practice problems are ready", "Your roadmap is ready"]);
    expect([lesson("failed"), practice("failed"), roadmap("failed")].map(queueTitle)).toEqual([
      "Your lesson couldn't be built",
      "Your practice problems couldn't be made",
      "Your roadmap couldn't be built",
    ]);
  });
});

describe("a queued item asked for again", () => {
  it("has its toast shown again when it had been dismissed; the other dismissals stay", () => {
    const queue = view(item("old", "waiting", 1), item("asked", "waiting", 2));
    const dismissed = new Map<string, QueueItem["state"]>([["old", "waiting"], ["asked", "waiting"]]);
    expect(toastItem(queue, dismissed)).toBeNull();
    const now = dismissalsWithout(dismissed, "asked");
    expect(toastItem(queue, now)?.id).toBe("asked");
    expect([...now.keys()]).toEqual(["old"]);
  });

  it("changes nothing when it wasn't dismissed", () => {
    const dismissed = new Map<string, QueueItem["state"]>([["old", "waiting"]]);
    expect(dismissalsWithout(dismissed, "asked")).toBe(dismissed);
  });
});
