import type { IncomingMessage, ServerResponse } from "node:http";
import { openmenteHome } from "../config.ts";
import { HttpError } from "./http.ts";
import { answerOrReveal, appealGrade } from "./practice-answer.ts";
import { askPracticeTutor } from "./practice-ask.ts";
import { generatePractice, sendConceptPractice } from "./practice-concept.ts";
import type { PracticeContext, PracticeDeps } from "./practice-shared.ts";

// The practice routes, one function each:
//   practice-concept.ts  a concept's practice page, and more problems for it
//   practice-answer.ts   answering a problem, showing its solution, a second opinion on a grade
//   practice-ask.ts      the tutor beside practice
//   practice-shared.ts   what they share, and what other modules use of practice (re-exported here)
export { gradeWorked, practiceItems, publicItem, secondOpinionConfig, workedItem, type PracticeDeps } from "./practice-shared.ts";

/** `/api/concepts/:id/practice`, `/api/items/:id/{attempt,reveal}` and `/api/goals/:slug/practice/ask`. */
export async function handlePractice(deps: PracticeDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const concept = /^\/api\/concepts\/([A-Za-z0-9-]+)\/practice$/.exec(path);
  const itemAction = /^\/api\/items\/([A-Za-z0-9-]+)\/(attempt|reveal|appeal)$/.exec(path);
  const ask = /^\/api\/goals\/([A-Za-z0-9-]+)\/practice\/ask$/.exec(path);
  if (!concept && !itemAction && !ask) return false;
  if (!deps.store) throw new HttpError(503, "state_unavailable", "Learner state isn't available.");
  const ctx: PracticeContext = { deps, store: deps.store, home: deps.home ?? openmenteHome(), req, res };
  const method = req.method ?? "GET";

  if (ask) {
    if (method !== "POST") return false;
    await askPracticeTutor(ctx, ask[1]!);
    return true;
  }
  if (concept && method === "GET") {
    await sendConceptPractice(ctx, concept[1]!);
    return true;
  }
  if (concept && method === "POST") {
    await generatePractice(ctx, concept[1]!);
    return true;
  }
  if (itemAction && method === "POST") {
    if (itemAction[2] === "appeal") await appealGrade(ctx, itemAction[1]!);
    else await answerOrReveal(ctx, itemAction[1]!, itemAction[2] === "reveal");
    return true;
  }
  return false;
}
