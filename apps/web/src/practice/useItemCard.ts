import { useState } from "react";
import * as api from "../api.ts";
import type { PracticeItem } from "../api.ts";
import { useActionEstimates } from "../CostEstimate.tsx";
import { usePhotoSubmitted } from "../PhoneLink.tsx";
import { ANSWER_LINE } from "./itemTypes.ts";

export interface ItemCardProps {
  item: PracticeItem;
  n: number;
  onUpdate: (i: PracticeItem) => void;
  /** Put this problem to the tutor beside the page, where there is one. */
  onAsk?: ((text: string) => void) | undefined;
  /** The age band the page is laid out for: the youngest give a number or a word, with no formula box. */
  band?: api.Band | null;
  /** Told when an answer starts being graded and when it is done (a check waits for it before it is finished). */
  onGrading?: ((grading: boolean) => void) | undefined;
}

/**
 * What the answer box holds to begin with: a code problem's starter, a passage to revise, or, in an open exam, the
 * answer already given (it can't be changed, and is shown as it was written).
 */
function firstResponse(item: PracticeItem): string {
  if (item.type === "code") return item.starter ?? "";
  if (item.type === "revise") return item.passage ?? "";
  if (item.exam) return [...item.attempts].reverse().find((a) => a.kind === "answer")?.response ?? "";
  return "";
}

/** Everything a problem's card holds: the answer being written, how the last one was graded, and what Submit and Show solution do. */
export function useItemCard({ item, n, onUpdate, onAsk, band = null, onGrading }: ItemCardProps) {
  const costs = useActionEstimates();
  // Math and science (not for the youngest): the check-in's answer box, with the formula editor and symbols (PW1).
  // For an answer checked by code, it holds the working, above the answer line; for a written one, the answer itself.
  const formulas = (item.pack === "math" || item.pack === "science") && band !== "k2";
  // Steps and answer in one box, graded as a check-in problem is (PW2), in practice and in a check (PW3); in a
  // standing exam, the working above the answer line (PW1), checked by code.
  const worked = formulas && ANSWER_LINE.has(item.type) && !item.standingExam;
  const withWorking = formulas && ANSWER_LINE.has(item.type) && !!item.standingExam;
  const [working, setWorking] = useState(() => [...item.attempts].reverse().find((a) => a.kind === "answer")?.working ?? "");
  const [response, setResponse] = useState(() => firstResponse(item));
  const [order, setOrder] = useState<number[]>(() => (item.events ?? []).map((_, i) => i));
  const [artistGuess, setArtistGuess] = useState("");
  const [yearGuess, setYearGuess] = useState("");
  const words = (response.trim().match(/\S+/g) ?? []).length;
  const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
  const unchanged = item.type === "revise" && norm(response) === norm(item.passage ?? "");
  const [coefs, setCoefs] = useState<string[]>([]);
  const [result, setResult] = useState<api.AttemptResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [hints, setHints] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const attempted = item.attempts.length > 0;
  const photoSubmitted = usePhotoSubmitted();

  /** The answer as it is sent: each kind of problem keeps its own in a different place. */
  function answerText(): string {
    if (item.type === "equation") return coefs.join(", ");
    if (item.type === "chronology") return order.join(",");
    if (item.type === "identify") return JSON.stringify({ artist: artistGuess.trim(), year: yearGuess.trim() });
    return response;
  }

  async function check() {
    setBusy(true);
    setError(null);
    onGrading?.(true);
    try {
      const answer = answerText();
      const r = await api.attempt(item.id, answer, withWorking ? working : undefined, worked);
      // Submitted: the phone's photo for it is done with (PH10).
      photoSubmitted(`item:${item.id}`);
      setResult(r);
      onUpdate(r.item);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onGrading?.(false);
    }
  }

  async function reveal() {
    setBusy(true);
    try {
      const r = await api.reveal(item.id);
      onUpdate(r.item);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const appealed = [...item.attempts].reverse().find((a) => a.kind === "answer")?.appeal ?? null;
  const latest = item.attempts.at(-1);
  const last = result ?? (attempted ? { correct: latest!.correct, feedback: latest!.feedback ?? "", score: latest!.score, grader: latest!.model ? ("llm" as const) : ("deterministic" as const) } : null);
  // A multiple-choice question is answered once: its key shows with the result, so a second pick says nothing (as in a check-in).
  const choiceDone = item.type === "choice" && item.correctIndex !== undefined && !item.exam;

  return {
    item, n, onUpdate, onAsk, costs, formulas, worked, withWorking,
    working, setWorking, response, setResponse, order, setOrder, artistGuess, setArtistGuess, yearGuess, setYearGuess,
    words, unchanged, coefs, setCoefs, result, setResult, busy, hints, setHints, error, attempted,
    check, reveal, appealed, last, choiceDone,
  };
}

export type ItemCardState = ReturnType<typeof useItemCard>;
/** How the latest answer was graded: the result just returned, or the last attempt kept with the problem. */
export type LastResult = NonNullable<ItemCardState["last"]>;
