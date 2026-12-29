import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConfigSchema, saveConfig } from "../config.ts";
import { createGateway, listen } from "../server.ts";
import type { LessonQueue } from "../session/queue.ts";
import type { QueueRow } from "../state/store.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

describe("the build-ahead calendar routes (BA1, BA2)", () => {
  let home: string;
  let store: Store;
  let server: Server;
  let base: string;
  const NOW = new Date("2026-12-14T12:00:00Z");

  const send = (method: "GET" | "POST", path: string, body?: unknown) =>
    fetch(`${base}${path}`, { method, headers: { "x-openmente-token": TEST_TOKEN, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "om-build-ahead-api-"));
    await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/a" }, usage: { prepareWindow: "3d" } }), home);
    store = new Store(statePath(home));
    store.saveProfile({
      name: "Ada",
      language: "en",
      timezone: "UTC",
      slots: [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, start: "18:00", minutes: 60 })),
    });
    const g = store.createGoal({ kind: "course", statement: "Astronomy", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
    store.addConcept(g.id, { title: "Stars", pack: "general", masteryCriteria: "Explain stars", estHours: 0.8 });
    const queue = {
      addAhead: (goalId: string, conceptId: string) => {
        const row = store.enqueueLesson(goalId, conceptId, null, false, false, { auto: true }) as QueueRow;
        store.updateQueueItem(row.id, { state: "waiting" });
        return row;
      },
      retry: (id: string) => store.queueItem(id),
      remove: (id: string) => store.dequeueLesson(id),
    } as unknown as LessonQueue;
    server = createGateway({ token: TEST_TOKEN, home, store, streamer: { streamSimple: () => (async function* () {})() } as never, lessonQueue: queue, now: () => NOW });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    store.close();
    await rm(home, { recursive: true, force: true });
  });

  it("lists the next seven days and prepares them, then shows each class's lesson status", async () => {
    const preview = (await (await send("GET", "/api/calendar/prepare-week")).json()) as { preview: { classes: { title: string; toBuild: boolean }[]; toBuild: number } };
    expect(preview.preview.classes.map((c) => c.title)).toEqual(["Stars"]);
    expect(preview.preview.toBuild).toBe(1);

    const prepared = (await (await send("POST", "/api/calendar/prepare-week", {})).json()) as { ok: true; queued: number };
    expect(prepared.queued).toBe(1);
    expect(store.lessonQueue().filter((q) => q.auto && q.conceptTitle === "Stars")).toHaveLength(1);

    const cal = (await (await send("GET", "/api/calendar?from=2026-12-14&to=2026-12-20")).json()) as { calendar: { classes: { conceptId: string | null; lesson?: { state: string; itemId?: string } }[] } };
    const cls = cal.calendar.classes.find((c) => c.lesson) ?? cal.calendar.classes[0]!;
    expect(cls.lesson?.state).toBe("waiting");
  });
});
