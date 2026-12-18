import { copyVersion } from "../library/copy-history.ts";
import { getSnapshot, type Block, type Snapshot } from "../library/reader.ts";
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

/** What a clean-up would send, for its estimate: a call for each part, its whole prompt in and its possible reply out. */
export function cleanUpCalls(goal: Goal, blocks: Block[], title: string, instructions: string | null): { scope: string; parts: { input: number; output: number }[] } {
  const { scope, ranges } = cleanUpScope(blocks, title, instructions);
  return { scope, parts: callsFor(goal, title, blocks, ranges, instructions ?? CLEAN_UP_DEFAULT) };
}

/**
 * Clean up a copy, part by part, and check it all. Nothing is changed. A part the model fails on is left unread and the
 * rest still asked: the parts already answered aren't thrown away. Asked in general, it takes nothing of the author's
 * out whole.
 */
export function proposeCleanUp(deps: LlmDeps, goal: Goal, snapshot: Snapshot, instructions: string | null, onPart: (done: number, total: number) => void): Promise<ChatProposal> {
  const { scope, ranges } = cleanUpScope(snapshot.blocks, snapshot.title, instructions);
  const asked = {
    scope,
    ranges,
    request: instructions ?? CLEAN_UP_DEFAULT,
    maxCalls: CLEAN_UP_CALLS,
    tooMany: CLEAN_UP_TOO_LONG,
    keepsGoing: true,
    leavesAuthorText: instructions === null,
  };
  return proposeInParts(deps, goal, snapshot, asked, onPart);
}

/** Where a copy's clean-up is: running (parts done, of how many), ready with its proposal, or failed with why. */
export type CleanUpStatus =
  | { state: "running"; done: number; total: number; instructions: string | null }
  | { state: "ready"; proposal: ChatProposal; instructions: string | null }
  | { state: "failed"; error: string; instructions: string | null };

/** Which source a clean-up is of, and which of its copies: `source` is null when it is gone, and differs when its number was given to another. */
export interface CopyNow {
  source: string | null;
  version: string | null;
}

interface Job {
  status: CleanUpStatus;
  abort: AbortController;
  /** The source and the copy it was started on. */
  source: string;
  version: string;
  /** The source and its copy as they are now. */
  current: () => CopyNow;
  /** When it was ready or failed: it is kept an hour after. */
  endedAt: number | null;
}

export const COPY_CHANGED = "The copy changed since; start again.";
export const READY_OUTDATED = "The copy changed since this clean-up; start again.";
/** How long a clean-up ready or failed is kept for the learner to come back to. */
export const KEPT_MS = 60 * 60 * 1000;

/**
 * The clean-ups of one store's copies, by source. Kept in memory: a clean-up survives the page being left, not the app
 * being stopped. One at a time for a copy. A clean-up belongs to its source and its copy: its source deleted (or its
 * number given to a new one), it is gone; its copy changed, one running is stopped and says so, and one ready says so
 * once and is gone.
 */
export class CleanUps {
  readonly #jobs = new Map<number, Job>();

  /** Where the copy's clean-up is. */
  status(sourceId: number, now = Date.now()): CleanUpStatus | null {
    const job = this.#jobs.get(sourceId);
    if (!job) return null;
    const copy = job.current();
    if (copy.source !== job.source || this.#expired(job, now)) {
      this.stop(sourceId);
      return null;
    }
    if (copy.version === job.version) return job.status;
    if (job.status.state === "ready") {
      // Said once: the proposal is for a copy there no longer is.
      this.#jobs.delete(sourceId);
      return { state: "failed", error: READY_OUTDATED, instructions: job.status.instructions };
    }
    this.#stopChanged(job, now);
    return job.status;
  }

  /**
   * Start a clean-up of the copy `current` reads: `run` asks the tutor, with the signal Cancel aborts and a way to say
   * how far it is. `errorText` says why it failed, for the learner.
   */
  start(
    sourceId: number,
    current: () => CopyNow,
    instructions: string | null,
    run: (signal: AbortSignal, onPart: (done: number, total: number) => void) => Promise<ChatProposal>,
    errorText: (err: unknown) => string,
    now = Date.now(),
  ): CleanUpStatus {
    this.#dropExpired(now);
    if (this.status(sourceId, now)?.state === "running") throw new StateError("conflict", "This copy is already being cleaned up.");
    const copy = current();
    if (copy.source === null || copy.version === null) throw new StateError("not_found", "This resource has no saved copy.");
    const job: Job = { status: { state: "running", done: 0, total: 0, instructions }, abort: new AbortController(), source: copy.source, version: copy.version, current, endedAt: null };
    this.#jobs.set(sourceId, job);
    const mine = () => this.#jobs.get(sourceId) === job && job.status.state === "running";
    const onPart = (done: number, total: number) => {
      if (!mine()) return;
      job.status = { state: "running", done, total, instructions };
      // Between parts: a copy changed, or a source gone, stops the parts not yet asked.
      this.status(sourceId);
    };
    run(job.abort.signal, onPart).then(
      (proposal) => {
        if (!mine()) return;
        job.status = { state: "ready", proposal, instructions };
        job.endedAt = Date.now();
      },
      (err: unknown) => {
        if (!mine()) return;
        job.status = { state: "failed", error: errorText(err), instructions };
        job.endedAt = Date.now();
      },
    );
    return job.status;
  }

  /** The copy was changed (made, undone, saved anew): a clean-up running on it is stopped, and says so. */
  copyChanged(sourceId: number): void {
    const job = this.#jobs.get(sourceId);
    if (job?.status.state === "running" && job.current().version !== job.version) this.#stopChanged(job, Date.now());
  }

  /** A change was made: when it is the clean-up's own proposal, the clean-up is done. */
  made(sourceId: number, version: string, ops: unknown[]): void {
    const job = this.#jobs.get(sourceId);
    if (job?.status.state !== "ready") return;
    const proposal = job.status.proposal;
    if (proposal.version === version && JSON.stringify(proposal.ops) === JSON.stringify(ops)) this.#jobs.delete(sourceId);
  }

  /** Cancel a clean-up that is running (no call is started after this), or let go of one ready or failed; also when its source is deleted. */
  stop(sourceId: number): void {
    const job = this.#jobs.get(sourceId);
    if (!job) return;
    this.#jobs.delete(sourceId);
    job.abort.abort();
  }

  #stopChanged(job: Job, now: number): void {
    job.abort.abort();
    job.status = { state: "failed", error: COPY_CHANGED, instructions: job.status.instructions };
    job.endedAt = now;
  }

  #expired(job: Job, now: number): boolean {
    return job.endedAt !== null && now - job.endedAt > KEPT_MS;
  }

  #dropExpired(now: number): void {
    for (const [sourceId, job] of this.#jobs) if (this.#expired(job, now)) this.#jobs.delete(sourceId);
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

/** Which source this is and which copy it has, for its clean-up: a source's number may be given again once it is deleted. */
export function copyNow(store: Store, sourceId: number): CopyNow {
  const source = store.db.get<{ goal_id: string; created_at: string }>("SELECT goal_id, created_at FROM library_sources WHERE id = ?", sourceId);
  if (!source) return { source: null, version: null };
  const snapshot = getSnapshot(store, sourceId);
  return { source: `${source.goal_id}:${source.created_at}`, version: snapshot ? copyVersion(snapshot.blocks) : null };
}
