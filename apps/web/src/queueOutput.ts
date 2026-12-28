import type { OutputCall, OutputRecord, QueueItem } from "./api.ts";

/** What a model call of a queue item's build is for, in a few words (QO1). */
const CALL_LABEL: Record<string, string> = {
  plan: "Roadmap",
  lesson: "Lesson",
  checks: "Check questions",
  figures: "Figures",
  practice: "Practice problems",
  answer_check: "Checking answers",
  proofs: "Checking lesson answers",
  grade: "Grading",
};

export function callLabel(purpose: string | null): string {
  if (purpose === null) return "Model call";
  return CALL_LABEL[purpose] ?? purpose;
}

/** How the call is going, or how it ended. */
export function callStateText(call: OutputCall): string {
  if (call.state === "writing") return "writing…";
  if (call.state === "done") return "done";
  if (call.state === "cancelled") return "stopped";
  if (call.message) return `failed: ${call.message}`;
  return "failed";
}

/** A number in two digits: 5 is "05". */
function twoDigits(n: number): string {
  return String(n).padStart(2, "0");
}

/** When the call started, as a clock on this computer: "14:03:05". */
export function startedText(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return `${twoDigits(at.getHours())}:${twoDigits(at.getMinutes())}:${twoDigits(at.getSeconds())}`;
}

/** The line above a call's text: what it is for, the model, how it is going, when it started. */
export function callHeading(call: OutputCall): string {
  const parts = [callLabel(call.purpose), call.model, callStateText(call)];
  const started = startedText(call.startedAt);
  if (started) parts.push(`started ${started}`);
  return parts.join(" · ");
}

/** Who a message of a call's prompt is from: "user" is "User". */
export function roleLabel(role: string): string {
  if (role === "user") return "User";
  if (role === "assistant") return "Assistant";
  if (role === "toolResult") return "Tool result";
  return role;
}

/** Does the item have a build whose output there may be? One waiting its turn has none yet. */
export function hasOutput(item: QueueItem): boolean {
  return item.state !== "waiting";
}

export const NO_OUTPUT: OutputRecord = { calls: [], trimmed: false, ended: false };

/** A call with a change made to it; the others as they are. */
function changeCall(record: OutputRecord, id: number, change: (call: OutputCall) => OutputCall): OutputRecord {
  const calls = record.calls.map((c) => {
    if (c.id !== id) return c;
    return change(c);
  });
  return { ...record, calls };
}

/** The record with one event of the output stream applied to it. */
export function applyOutputEvent(record: OutputRecord, name: string, data: unknown): OutputRecord {
  if (name === "record") return data as OutputRecord;
  if (name === "call") return { ...record, calls: [...record.calls, (data as { call: OutputCall }).call] };
  if (name === "delta") {
    const piece = data as { call: number; text: string; thinking: boolean };
    return changeCall(record, piece.call, (c) => {
      if (piece.thinking) return { ...c, thinking: c.thinking + piece.text };
      return { ...c, text: c.text + piece.text };
    });
  }
  if (name === "call-end") {
    const end = data as { call: number; state: OutputCall["state"]; message: string | null };
    return changeCall(record, end.call, (c) => ({ ...c, state: end.state, message: end.message }));
  }
  if (name === "end") return { ...record, ended: true };
  return record;
}
