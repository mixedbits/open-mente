import { z } from "zod";
import { readJsonBody, sendJson } from "./http.ts";
import { requireStore, stateToHttp, type RouteContext } from "./learner-shared.ts";

const named = z.strictObject({ name: z.string() });
const destination = z.strictObject({ folderId: z.uuid().nullable() });

export async function handleGoalFolders(ctx: RouteContext, path: string, method: string): Promise<boolean> {
  const folders = /^\/api\/goal-folders(?:\/([a-zA-Z0-9-]+))?$/.exec(path);
  const move = /^\/api\/goals\/([a-zA-Z0-9-]+)\/folder$/.exec(path);
  if (!folders && !move) return false;
  const store = requireStore(ctx.deps);
  const id = folders?.[1];
  try {
    if (move && method === "PUT") {
      const { folderId } = destination.parse(await readJsonBody(ctx.req));
      store.moveGoal(move[1]!, folderId);
      sendJson(ctx.res, 200, { ok: true });
    } else if (folders && !id && method === "GET") {
      sendJson(ctx.res, 200, { folders: store.listGoalFolders() });
    } else if (folders && (id ? method === "PATCH" : method === "POST")) {
      const { name } = named.parse(await readJsonBody(ctx.req));
      sendJson(ctx.res, id ? 200 : 201, { folder: store.saveGoalFolder(name, id) });
    } else if (id && method === "DELETE") {
      store.deleteGoalFolder(id);
      sendJson(ctx.res, 200, { ok: true });
    } else return false;
    return true;
  } catch (err) {
    stateToHttp(err);
  }
}
