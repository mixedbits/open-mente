import { useState } from "react";
import * as api from "../api.ts";
import type { PracticeItem } from "../api.ts";
import { useActionEstimates } from "../CostEstimate.tsx";
import { usePhotoSubmitted } from "../PhoneLink.tsx";
import { ANSWER_LINE, answerChangeable } from "./itemTypes.ts";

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
  /** An open check's question as it is kept now (CQ2): read again when a changed answer isn't taken. */
  readAgain?: (() => Promise<PracticeItem | undefined>) | undefined;
}

/** In an open exam, the answer already given, as it was sent; null when there is none (or the exam is over). */
function givenAnswer(item: PracticeItem): string | null {
  if (!item.exam) return null;
  return [...item.attempts].reverse().find((a) => a.kind === "answer")?.response ?? null;
}

/**
 * What the answer box holds to begin with: in an open exam, the answer already given (shown as it was written, to
 * change in a check, CQ2); otherwise a code problem's starter, a passage to revise, or nothing.
 */
function firstResponse(item: PracticeItem): string {
  const given = givenAnswer(item);
  if (given !== null) return given;
  if (item.type === "code") return item.starter ?? "";
  if (item.type === "revise") return item.passage ?? "";
  return "";
}

/** The order of a chronology: the one given in an open exam ("2,0,1"), or as the events are shown. */
function firstOrder(item: PracticeItem): number[] {
  const given = givenAnswer(item);
  if (given) return given.split(",").map(Number);
  return (item.events ?? []).map((_, i) => i);
}

/** An equation's coefficients: the ones given in an open exam ("1, 2, 1"), or none yet. */
function firstCoefs(item: PracticeItem): string[] {
  const given = givenAnswer(item);
  if (given) return given.split(", ");
  return [];
}

/** Who made an artwork and when: the guess given in an open exam, or none yet. */
function firstGuess(item: PracticeItem): { artist: string; year: string } {
  const given = givenAnswer(item);
  if (!given) return { artist: "", year: "" };
  try {
    const parsed = JSON.parse(given) as { artist?: string; year?: string };
    return { artist: parsed.artist ?? "", year: parsed.year ?? "" };
  } catch {
    return { artist: "", year: "" };
  }
}

/**
 * After an answer sent to a check wasn't taken (CQ2): what the boxes hold again (the answer the check kept), and the
 * line that says which answer that is, after why it wasn't taken.
 */
export function keptAnswer(kept: PracticeItem, why: string) {
  const guess = firstGuess(kept);
  const note = givenAnswer(kept) === null ? "No answer is kept for this question yet." : "The answer kept is the one now in the box.";
  return { response: firstResponse(kept), order: firstOrder(kept), coefs: firstCoefs(kept), artist: guess.artist, year: guess.year, message: `${why} ${note}` };
}

/** Everything a problem's card holds: the answer being written, how the last one was graded, and what Submit and Show solution do. */
export function useItemCard({ item, n, onUpdate, onAsk, band = null, onGrading, readAgain }: ItemCardProps) {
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
  const [order, setOrder] = useState<number[]>(() => firstOrder(item));
  const [artistGuess, setArtistGuess] = useState(() => firstGuess(item).artist);
  const [yearGuess, setYearGuess] = useState(() => firstGuess(item).year);
  const words = (response.trim().match(/\S+/g) ?? []).length;
  const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
  const unchanged = item.type === "revise" && norm(response) === norm(item.passage ?? "");
  const [coefs, setCoefs] = useState<string[]>(() => firstCoefs(item));
  const [result, setResult] = useState<api.AttemptResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [hints, setHints] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // An answer just changed here (CQ2): the note under it says so.
  const [changed, setChanged] = useState(false);
  const attempted = item.attempts.length > 0;
  // Answered in an exam that takes one answer each (a standing exam): nothing more is sent. A check's answer can be changed (CQ2).
  const locked = !!item.exam && attempted && !answerChangeable(item);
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
      setChanged(answerChangeable(item) && attempted);
      onUpdate(r.item);
    } catch (e) {
      setError((e as Error).message);
      if (answerChangeable(item)) await showKeptAnswer((e as Error).message);
    } finally {
      setBusy(false);
      onGrading?.(false);
    }
  }

  /** A changed answer wasn't taken (CQ2): put the one kept back in the box, and say so. */
  async function showKeptAnswer(why: string) {
    const kept = await readAgain?.().catch(() => undefined);
    if (!kept) return;
    const shown = keptAnswer(kept, why);
    setResponse(shown.response);
    setOrder(shown.order);
    setCoefs(shown.coefs);
    setArtistGuess(shown.artist);
    setYearGuess(shown.year);
    onUpdate(kept);
    setError(shown.message);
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
  // A check's answer sent again unchanged would be graded again for nothing.
  const sameAsGiven = answerChangeable(item) && attempted && answerText() === givenAnswer(item);

  return {
    item, n, onUpdate, onAsk, costs, formulas, worked, withWorking,
    working, setWorking, response, setResponse, order, setOrder, artistGuess, setArtistGuess, yearGuess, setYearGuess,
    words, unchanged, coefs, setCoefs, result, setResult, busy, hints, setHints, error, attempted, locked, changed,
    check, reveal, appealed, last, choiceDone, sameAsGiven,
  };
}

export type ItemCardState = ReturnType<typeof useItemCard>;
/** How the latest answer was graded: the result just returned, or the last attempt kept with the problem. */
export type LastResult = NonNullable<ItemCardState["last"]>;
