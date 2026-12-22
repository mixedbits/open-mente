import { useEffect, useState } from "react";
import type { QueueItem } from "./api.ts";
import { planStageText } from "./planProgress.ts";
import { buildTimeText, checkpointStageText, isCheckpoint, isPlan, isPractice, isWorksheet, worksheetStageText, type ItemProgress } from "./queueItems.ts";
import { prepText } from "./session/steps.ts";

/** A text without the "…" at its end (the line adds its own, moving, while the item is built). */
function withoutDots(text: string): string {
  return text.replace(/…$/, "");
}

/**
 * What a queue item is doing, in words; null when it is ready (its title says so). `ahead`: how many items are
 * built before it. `held`: the queue is paused while models are changed.
 */
export function doingText({ item, ahead, held }: ItemProgress): string | null {
  if (item.state === "ready") return null;
  if (item.state === "failed") return item.message ?? "Couldn't be built.";
  if (item.fetching) return withoutDots(item.fetching);
  if (item.state === "building" && isPlan(item)) return withoutDots(planStageText(item.stage));
  if (item.state === "building" && isCheckpoint(item)) return checkpointStageText(item.stage);
  if (item.state === "building" && isWorksheet(item)) return worksheetStageText(item.stage);
  // (Its title says practice problems are being made: the line says what that is.)
  if (item.state === "building" && isPractice(item)) return "Writing and checking the problems";
  if (item.state === "building") return withoutDots(prepText(item.stage ? ({ stage: item.stage } as never) : null));
  // Waiting, and nothing new starts while models are changed. (What is being built goes on.)
  if (held) return "Paused while you change models";
  if (ahead === 0) return "Next in the queue";
  return `Waiting its turn: ${ahead} before it`;
}

/** The time now, read again every second while `ticking`. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

/** How the words about what an item is doing look: an error, moving dots while it is built, or plain. */
function doingClass(item: QueueItem): string {
  if (item.state === "failed") return "queue-doing error-text";
  if (item.state === "building") return "queue-doing thinking";
  return "queue-doing";
}

/**
 * The one line about a queue item (QD1), the same in the toast, on the Queue page and on the page that waits for
 * it: what it is doing, then how long its build has run (counting up every second) or took: "Writing the
 * explanation… · 1:05", "Built in 1:42", "Failed after 0:12". Nothing when there is nothing to say.
 * (The gateway and the page are on one computer, so their clocks agree.)
 */
export function QueueProgress(progress: ItemProgress) {
  const { item } = progress;
  const now = useNow(item.state === "building");
  const doing = doingText(progress);
  const time = buildTimeText(item, now);
  if (doing === null && time === null) return null;
  return (
    <span className="queue-progress">
      {doing !== null && (
        <span className={doingClass(item)} {...(item.state === "failed" ? { title: doing } : {})}>
          {doing}
        </span>
      )}
      {time !== null && <span className="queue-time">{time}</span>}
    </span>
  );
}
