import type { Block, Snapshot } from "../library/reader.ts";
import type { LlmDeps } from "../session/llm.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { callsFor, proposeInParts, requestScope, type ChatProposal, type Range } from "./change-request.ts";

/**
 * **Clean up this copy** (RT4, D138, DESIGN §13k): the copy is asked of whole, section by section, with RT3's
 * machinery, for what a reading gets wrong: page furniture, split words, broken tables, characters read wrongly,
 * blocks of the wrong kind. The learner may say what to clean instead. It runs in the background, so the page can be
 * left and come back to; its progress is asked for, Cancel stops further calls, and what it proposes is shown together,
 * made only on **Make it** (D135).
 */

/** What a clean-up asks for when the learner says nothing: how the copy was read, never what the author wrote. */
export const CLEAN_UP_DEFAULT =
  "Clean up how this copy was read, and nothing else: take out page furniture (running heads and feet, page numbers, a site's menus, buttons and notices), join words split at a line end, rebuild tables that came out as lines, repair characters read wrongly, and give blocks read as the wrong kind their kind (a heading read as a paragraph, a list item read as a paragraph). Leave the author's own text as it is.";

/**
 * How many calls a clean-up may make. More than a request in the conversation (40): it runs in the background, and its
 * estimate counts every call. A copy as long as the app keeps (600,000 characters, 4,000 blocks) is asked in 75 to 200
 * parts, more when its sections are many and short: past this, a section is to be named.
 */
export const CLEAN_UP_CALLS = 300;
export const CLEAN_UP_TOO_LONG = "This copy is too long to clean up at once: name a section (“section 3”).";

/** What a clean-up is asked of: the sections the learner's words name, else the whole copy, section by section. The default words name none. */
export function cleanUpScope(blocks: Block[], title: string, instructions: string | null): { scope: string; ranges: Range[] } {
  return requestScope(blocks, title, { request: instructions ?? "", at: null });
}

/** What a clean-up would send, for its estimate: a call for each part, its text in and its possible reply out. */
export function cleanUpCalls(blocks: Block[], title: string, instructions: string | null): { scope: string; parts: { input: number; output: number }[] } {
  const { scope, ranges } = cleanUpScope(blocks, title, instructions);
  return { scope, parts: callsFor(blocks, ranges) };
}

/** Clean up a copy, part by part, and check it all. Nothing is changed. */
export function proposeCleanUp(deps: LlmDeps, goal: Goal, snapshot: Snapshot, instructions: string | null, onPart: (done: number, total: number) => void): Promise<ChatProposal> {
  const { scope, ranges } = cleanUpScope(snapshot.blocks, snapshot.title, instructions);
  const asked = { scope, ranges, request: instructions ?? CLEAN_UP_DEFAULT, maxCalls: CLEAN_UP_CALLS, tooMany: CLEAN_UP_TOO_LONG };
  return proposeInParts(deps, goal, snapshot, asked, onPart);
}

/** Where a copy's clean-up is: running (parts done, of how many), ready with its proposal, or failed with why. */
export type CleanUpStatus =
  | { state: "running"; done: number; total: number; instructions: string | null }
  | { state: "ready"; proposal: ChatProposal; instructions: string | null }
  | { state: "failed"; error: string; instructions: string | null };

interface Job {
  status: CleanUpStatus;
  abort: AbortController;
}

/**
 * The clean-ups of one store's copies, by source. Kept in memory: a clean-up survives the page being left, not the app
 * being stopped. One at a time for a copy.
 */
export class CleanUps {
  readonly #jobs = new Map<number, Job>();

  /** Where the copy's clean-up is. A ready one made for another copy than `version` (the copy changed since) is let go of. */
  status(sourceId: number, version: string | null): CleanUpStatus | null {
    const job = this.#jobs.get(sourceId);
    if (!job) return null;
    if (job.status.state === "ready" && job.status.proposal.version !== version) {
      this.#jobs.delete(sourceId);
      return null;
    }
    return job.status;
  }

  /**
   * Start a clean-up: `run` asks the tutor, with the signal Cancel aborts and a way to say how far it is. `errorText`
   * says why it failed, for the learner.
   */
  start(
    sourceId: number,
    instructions: string | null,
    run: (signal: AbortSignal, onPart: (done: number, total: number) => void) => Promise<ChatProposal>,
    errorText: (err: unknown) => string,
  ): CleanUpStatus {
    if (this.#jobs.get(sourceId)?.status.state === "running") throw new StateError("conflict", "This copy is already being cleaned up.");
    const job: Job = { status: { state: "running", done: 0, total: 0, instructions }, abort: new AbortController() };
    this.#jobs.set(sourceId, job);
    const current = () => this.#jobs.get(sourceId) === job;
    const onPart = (done: number, total: number) => {
      if (current()) job.status = { state: "running", done, total, instructions };
    };
    run(job.abort.signal, onPart).then(
      (proposal) => {
        if (current()) job.status = { state: "ready", proposal, instructions };
      },
      (err: unknown) => {
        if (current()) job.status = { state: "failed", error: errorText(err), instructions };
      },
    );
    return job.status;
  }

  /** Cancel a clean-up that is running (no call is started after this), or let go of one ready or failed. */
  stop(sourceId: number): void {
    const job = this.#jobs.get(sourceId);
    if (!job) return;
    this.#jobs.delete(sourceId);
    job.abort.abort();
  }
}

/** Each store's clean-ups: a gateway has one store, a test a store each. */
const cleanUpsByStore = new WeakMap<Store, CleanUps>();

export function cleanUpsOf(store: Store): CleanUps {
  let cleanUps = cleanUpsByStore.get(store);
  if (!cleanUps) {
    cleanUps = new CleanUps();
    cleanUpsByStore.set(store, cleanUps);
  }
  return cleanUps;
}
