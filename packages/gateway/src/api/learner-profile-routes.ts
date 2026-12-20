import { z } from "zod";
import { announceTheme } from "../appearance.ts";
import { loadConfig, updateConfig } from "../config.ts";
import { StateError, type Store } from "../state/store.ts";
import { scheduleStandingWrite, writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { ProfileSchema } from "./learner-schemas.ts";
import { requireStore, type RouteContext } from "./learner-shared.ts";

/** The routes about who is learning and their settings: `/api/learners*`, `/api/profile`, `/api/settings/reminders`. */
export async function handleProfileRoutes(ctx: RouteContext, path: string, method: string): Promise<boolean> {
  // Learners (D99): everyone who learns with this app, and which one it is showing.
  if (path === "/api/learners") {
    const store = requireStore(ctx.deps);
    if (method === "GET") {
      listLearners(ctx, store);
      return true;
    }
    if (method === "POST") {
      await addLearner(ctx, store);
      return true;
    }
  }

  const show = /^\/api\/learners\/([A-Za-z0-9-]+)\/show$/.exec(path);
  if (show && method === "POST") {
    await showLearner(ctx, requireStore(ctx.deps), show[1]!);
    return true;
  }

  if (path === "/api/profile") {
    const store = requireStore(ctx.deps);
    if (method === "GET") {
      sendJson(ctx.res, 200, { profile: store.getProfile() });
      return true;
    }
    if (method === "PUT") {
      await saveProfile(ctx, store);
      return true;
    }
  }

  // Desktop reminders on/off (P3).
  if (path === "/api/settings/reminders") return remindersRoute(ctx, method);
  if (path === "/api/settings/theme") return themeRoute(ctx, method);

  return false;
}

function learnerList(store: Store) {
  return store.listLearners().map((l) => ({ id: l.id, name: l.name, grade: l.grade, current: l.current }));
}

/** GET /api/learners */
function listLearners({ res }: RouteContext, store: Store): void {
  sendJson(res, 200, { learners: learnerList(store) });
}

/** POST /api/learners — another learner, who becomes the one shown. */
async function addLearner({ req, res, home }: RouteContext, store: Store): Promise<void> {
  // Another learner is added once someone is set up (the first one is the profile's own form).
  if (!store.currentLearner()) throw new HttpError(409, "profile_required", "Set up your profile first.");
  const body = ProfileSchema.parse(await readJsonBody(req));
  if (!body.name) throw new HttpError(400, "invalid", "Give the learner a name.");
  const learner = store.addLearner(body);
  scheduleStandingWrite(store, home);
  const added = { id: learner.id, name: learner.name, grade: learner.grade, current: true };
  sendJson(res, 201, { learner: added, learners: learnerList(store) });
}

/** POST /api/learners/:id/show — the app shows this learner from now on. */
async function showLearner({ req, res }: RouteContext, store: Store, learnerId: string): Promise<void> {
  await readJsonBody(req);
  try {
    store.switchLearner(learnerId);
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(404, "not_found", err.message);
    throw err;
  }
  sendJson(res, 200, { learners: learnerList(store) });
}

/** PUT /api/profile */
async function saveProfile({ req, res, home }: RouteContext, store: Store): Promise<void> {
  const body = ProfileSchema.parse(await readJsonBody(req));
  const profile = store.saveProfile(body);
  // Profile shows up in every goal's LEARNER.md.
  for (const g of store.listGoals()) await writeGoalWorkspace(store, home, g.id);
  sendJson(res, 200, { profile });
}

/** GET and PUT /api/settings/theme: light, dark or auto, for the whole app on this computer. Returns false for any other method. */
async function themeRoute({ req, res, home }: RouteContext, method: string): Promise<boolean> {
  if (method === "PUT") {
    const body = z.strictObject({ theme: z.enum(["auto", "light", "dark"]) }).parse(await readJsonBody(req));
    const saved = await updateConfig((now) => ({ ...now, theme: body.theme }), home);
    announceTheme(saved.theme);
    sendJson(res, 200, { theme: saved.theme });
    return true;
  }
  if (method === "GET") {
    sendJson(res, 200, { theme: (await loadConfig(home)).theme });
    return true;
  }
  return false;
}

/** GET and PUT /api/settings/reminders. Returns false for any other method. */
async function remindersRoute({ req, res, home }: RouteContext, method: string): Promise<boolean> {
  const config = await loadConfig(home);
  if (method === "PUT") {
    const body = z.strictObject({ sessions: z.boolean().optional(), reviews: z.boolean().optional() }).parse(await readJsonBody(req));
    const saved = await updateConfig((now) => ({ ...now, reminders: { ...now.reminders, ...body } }), home);
    sendJson(res, 200, { reminders: saved.reminders });
    return true;
  }
  if (method === "GET") {
    sendJson(res, 200, { reminders: config.reminders });
    return true;
  }
  return false;
}
