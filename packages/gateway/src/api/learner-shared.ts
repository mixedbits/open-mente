import { execFile } from "node:child_process";
import { mkdir, rename, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { documentInfo } from "../goal/document.ts";
import { topicCandidates } from "../goal/fit.ts";
import { packFor } from "../packs/registry.ts";
import { localDateOf, chosenConceptForGoalOnDay } from "../session/chosen-day.ts";
import { missedStudyTimes } from "../session/missed.ts";
import { StateError, type ConceptView, type Goal, type Store } from "../state/store.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { goalDir } from "../workspace/write.ts";
import { HttpError } from "./http.ts";

export interface LearnerDeps {
  store?: Store;
  home?: string;
  /** Opens a folder in the OS file manager. Injectable for tests. */
  reveal?: (dir: string) => Promise<void>;
  /** For the one thing here that asks a model: the tutor's check of which goals fit a topic (D96). */
  openrouterPrices?: OpenRouterPrices;
}

/** What every learner route is given: the request, the response, and where the app keeps its files. */
export interface RouteContext {
  deps: LearnerDeps;
  req: IncomingMessage;
  res: ServerResponse;
  home: string;
}

/** Open a directory in Finder / Explorer / the Linux file manager. Arguments only, no shell. */
export function revealInFileManager(dir: string): Promise<void> {
  const [cmd, args] =
    process.platform === "darwin" ? ["open", [dir]] : process.platform === "win32" ? ["explorer", [dir]] : ["xdg-open", [dir]];
  return new Promise((resolve, reject) => {
    execFile(cmd as string, args as string[], (err) => (err && process.platform !== "win32" ? reject(err) : resolve()));
  });
}

/** "/Users/ada/.openmente/…" → "~/.openmente/…" for display. */
export function displayPath(path: string, home = homedir()): string {
  return home && (path === home || path.startsWith(home + "/")) ? "~" + path.slice(home.length) : path;
}

export function stateToHttp(err: unknown): never {
  if (err instanceof StateError) {
    throw new HttpError(err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400, err.code, err.message);
  }
  throw err;
}

export function requireStore(deps: LearnerDeps): Store {
  if (!deps.store) throw new HttpError(503, "state_unavailable", "Learner state isn't available.");
  return deps.store;
}

/** The time, as it is written at the end of a folder's name in the trash. */
export function trashStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

/** Moves a goal's folder to ~/.openmente/trash. Returns where it went, or null when the goal has no folder. */
export async function moveGoalFolderToTrash(home: string, slug: string, stamp: string): Promise<string | null> {
  const dir = goalDir(home, slug);
  if (!(await stat(dir).catch(() => null))) return null;
  const trash = join(home, "trash");
  await mkdir(trash, { recursive: true, mode: 0o700 });
  const to = join(trash, `${slug}-${stamp}`);
  await rename(dir, to);
  return to;
}

/** For a topic's own goal that has no roadmap yet: goals the learner already has that could cover the topic instead (D96), those that fit first. */
function goalsThatCouldCoverIt(store: Store, goal: Goal, concepts: ConceptView[]) {
  if (!goal.parentConceptId || concepts.length > 0) return { fits: [], fitsJudged: null };
  const { candidates, judged } = topicCandidates(store, goal.parentConceptId);
  return { fits: candidates, fitsJudged: judged };
}

/** A goal's page: the goal with its roadmap, cards, plan and files. What most routes here answer with. */
export function goalSummary(store: Store, goalId: string, workspace: string) {
  const goal = store.getGoal(goalId);
  const concepts = store.concepts(goal.id);
  const slips = store.recentSlips(goal.id);
  const chosenToday = chosenConceptForGoalOnDay(store, goal.id, localDateOf(store.learnerOf(goal.id), new Date()));
  return {
    goal,
    /** A class the learner chose for today (CAL3): offered first, in place of the roadmap's next one. */
    chosenToday: chosenToday ? { conceptId: chosenToday.id, title: chosenToday.title } : null,
    // `practice`: the concept's pack has verified practice (packs/registry.ts), so the UI needn't keep a list.
    // `onPaper`: it can be on a worksheet or homework, which a plugin's exercises can't.
    // `slips`: slips in the steps in its latest lessons (GI4), apart from its mix-ups (`openMisconceptions`).
    // `nextStep`: what is left to its next level (GI2), for a concept with work on it here (one studied in another goal says where it stands there).
    concepts: concepts.map((c) => ({ ...c, practice: !!packFor(c, goal.id), onPaper: !!packFor(c), nextStep: c.mastery.evidenceCount > 0 && !c.subgoal && !c.sameAs ? store.nextStep(c.id) : null, slips: slips.get(c.id) ?? [] })),
    dueCards: store.dueCards(goal.id).length,
    totalCards: store.allCards(goal.id).length,
    workspace,
    workspaceDisplay: displayPath(workspace),
    milestones: store.milestones(goal.id),
    plan: store.currentPlan(goal.id) ?? null,
    /** A sub-goal's place (H2): the goals above it, top first, and the concept it expands. */
    ancestors: store.ancestors(goal.id).map((g) => ({ slug: g.slug, statement: g.statement })),
    /** The course document the goal was built with (D97): its name, pages and figures. */
    document: documentInfo(store, goal.id),
    /** The topics, in other goals, that this goal covers (D96). */
    covers: store.covers(goal.id),
    ...goalsThatCouldCoverIt(store, goal, concepts),
    /** Additions proposed for a higher target, waiting for review (G2). */
    extension: store.pendingExtension(goal.id) ?? null,
    /** The roadmap can be rebuilt: it's approved and nothing has been studied yet. */
    canRebuild: concepts.length > 0 && !store.hasProgress(goal.id),
    /** Study times missed in the last two weeks (strict goals get a nudge, DESIGN §10). */
    missed: concepts.length > 0 ? missedStudyTimes(store, goal.id, new Date()) : { missed: 0, scheduled: 0, nudge: false },
    sources: store.sources(goal.id).map(({ id, kind, title, text }) => ({ id, kind, title, chars: text.length })),
  };
}
