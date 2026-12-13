import { describe, expect, it } from "vitest";
import type { LessonQueueView, QueueItem } from "./api.ts";
import { toastItem } from "./LessonQueue.tsx";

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
});
