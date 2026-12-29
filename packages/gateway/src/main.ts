// First: every outbound request goes through the gate (D151), before any other module is loaded.
import "./net/gate-on.ts";
import { PluginCatalogue } from "./plugins/catalogue.ts";
import { UpdateChoices } from "./plugins/choices.ts";
import { DailyLook } from "./plugins/daily.ts";
import { PluginHost } from "./plugins/host.ts";
import { PluginShelf } from "./plugins/shelf.ts";
import { setPlugins } from "./plugins/taking-part.ts";
import { setGatewayHost } from "./net/egress.ts";
import { visionChain } from "./models/vision.ts";
import { loadConfig, openmenteHome, tightenPrivateHome } from "./config.ts";
import { phoneGrading, phoneNote, phoneQuestions } from "./api/phone.ts";
import { PhoneLinks } from "./phone/phone.ts";
import { createStreamer } from "./models/runtime.ts";
import { statePath } from "./state/db.ts";
import { Store } from "./state/store.ts";
import { forgetUnusedTexts } from "./state/build-records.ts";
import { createFields, createTranscript } from "./api/standing.ts";
import { StandingExams } from "./standing/exams.ts";
import { Verifier } from "./verify/verifier.ts";
import { SessionPreparer } from "./session/prepare.ts";
import { LessonQueue } from "./session/queue.ts";
import { planBuildsFor } from "./planner/builds.ts";
import { recoverInterruptedTurns } from "./api/tutor-turns.ts";
import { planBuilder } from "./planner/run-build.ts";
import { whyNotStudyable } from "./api/session.ts";
import { SessionScheduler } from "./session/scheduler.ts";
import { BuildPlanner } from "./session/build-ahead.ts";
import { createGateway, listen, VERSION } from "./server.ts";
import { worksheetBuilder } from "./api/worksheet-make.ts";
import { UsageLedger } from "./usage/ledger.ts";
import { ArtLibrary } from "./art/library.ts";
import { Assessments } from "./assessment/assessments.ts";
import { OpenRouterPrices } from "./usage/prices.ts";
import { setLanguageStore } from "./learner/language.ts";
import { setUsageRecorder } from "./usage/scope.ts";
import { budgetStatus } from "./usage/budget.ts";
import { notifyLine, Reminders } from "./session/reminders.ts";
import { shownInPractice } from "./packs/math/pack.ts";
import { goalDir } from "./workspace/write.ts";
import { randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import { announceTheme, sendThemesTo } from "./appearance.ts";
import { delimiter, join } from "node:path";

/**
 * Gateway entry point.
 *
 * Env:
 *   OPENMENTE_PORT                  port to bind on 127.0.0.1 (default 18790; 0 = pick a free port)
 *   OPENMENTE_WEB_DIR               directory with the built web UI
 *   OPENMENTE_EXIT_ON_STDIN_CLOSE   "1" = exit when stdin closes (desktop sidecar: dies with its parent)
 *   OPENMENTE_QUEUE_GAP_MS          how long the queue rests between builds, in ms (default 5000; the e2e run uses 0)
 *   OPENMENTE_PLUGINS               folders of plugins being written, run unsigned (only when run from the source, with Node)
 *   OPENMENTE_TEST_LOCAL_PAGES      "1" = pages served by this computer itself can be saved (only the e2e run, which serves its own)
 *   OPENMENTE_TOKEN                 the launch's token, at least 32 characters (D152): every /api request must carry it. The
 *                                   desktop app makes one each launch; without one, one is made here and the app's
 *                                   address with it is printed on stderr
 *
 * Prints exactly one line `OPENMENTE_READY {"port":N,"version":"…"}` on stdout once listening.
 * The desktop shell waits for that line before showing the UI.
 */

const port = Number(process.env.OPENMENTE_PORT ?? 18790);
const webDir = process.env.OPENMENTE_WEB_DIR || undefined;

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`[gateway] invalid OPENMENTE_PORT: ${process.env.OPENMENTE_PORT}`);
  process.exit(2);
}

/** The launch's token (D152): the one given, or one made here. Taken out of the environment, so no program started from here has it. */
function launchToken(): { token: string; made: boolean } {
  const given = process.env.OPENMENTE_TOKEN;
  delete process.env.OPENMENTE_TOKEN;
  if (!given) return { token: randomBytes(32).toString("hex"), made: true };
  if (given.length < 32) {
    console.error("[gateway] OPENMENTE_TOKEN is too short (at least 32 characters)");
    process.exit(2);
  }
  return { token: given, made: false };
}
const { token, made: tokenMade } = launchToken();

const home = openmenteHome();
// The home folder only this user can open, and the credentials file only this user can read (D154).
await tightenPrivateHome(home);
const store = new Store(statePath(home));
// Estimates as of now, by this version's rules.
store.recomputeAllMastery();
// Text no record of how something was made uses any more (PX1): one whose lesson or roadmap went another way.
forgetUnusedTexts(store.db);
const streamer = createStreamer();
setLanguageStore(store);
// Every model call is recorded and priced (DESIGN §13). OpenRouter prices are read live, once a day.
const openrouterPrices = new OpenRouterPrices();
const ledger = new UsageLedger(store.db, { config: () => loadConfig(home), openrouter: openrouterPrices });
setUsageRecorder(ledger.recorder);
// Started lazily on first use: the checker program (Python and SymPy in WebAssembly, packages/checker).
const verifier = new Verifier();
// Plugins' figures have their Python run by one of their own (D198), so that none can keep answers from being checked.
const figurePython = new Verifier();
// Museum public-domain artworks and the learner's own images (visual-art pack).
const art = new ArtLibrary(store.db, home);
Assessments.recoverInterrupted(store);
StandingExams.recoverInterrupted(store);
// A tutor's turn the app was closed during is marked failed, so its page says so and offers it again (JB1).
recoverInterruptedTurns(store);
const preparer = new SessionPreparer({ store, streamer, verifier, art, home, openrouter: openrouterPrices });
// Lessons the learner queued (QU1): built one after another, picked up where they were left.
// A goal's roadmap is built through it too (QP1).
const assessments = new Assessments({ store, streamer, verifier, art });
const lessonQueue = new LessonQueue(store, preparer, {
  studyable: (goalId, conceptId) => whyNotStudyable(store, goalId, conceptId),
  buildPlan: planBuilder({ store, streamer, home, openrouterPrices }),
  // The learner gave the pledge, where one is needed, when the check was put in the queue (CQ1). No milestone: the
  // starting-point check (PQ2).
  // A worksheet (WQ1), written and proved like practice problems.
  buildWorksheet: worksheetBuilder({ store, streamer, verifier, art, home }),
  buildCheckpoint: async (goalId, milestoneId, signal, onProgress, prompt) => assessments.create(store.getGoal(goalId), milestoneId ? "checkpoint" : "diagnostic", milestoneId, await loadConfig(home), onProgress, signal, true, prompt ?? null),
  allowedAhead: async () => budgetStatus(store.db, await loadConfig(home), store.budgetTimezone()).backgroundAllowed,
  ...queueGap(),
});
const buildPlanner = new BuildPlanner({ store, queue: lessonQueue, preparer, config: () => loadConfig(home) });
/** The queue's rest between builds, when one is set (OPENMENTE_QUEUE_GAP_MS); otherwise its own. */
function queueGap(): { gapMs?: number } {
  const gap = Number(process.env.OPENMENTE_QUEUE_GAP_MS);
  if (!process.env.OPENMENTE_QUEUE_GAP_MS || !Number.isFinite(gap) || gap < 0) return {};
  return { gapMs: gap };
}
/** The models were changed: what was being created with the old ones is canceled (D107); queued lessons are built again. */
const onModelsChanged = () => {
  planBuildsFor(store).cancelAll();
  preparer.cancelAll();
  lessonQueue.modelsChanged();
  // The first model chosen is the end of setting up: what fits the first goal can be suggested on its page.
  void dailyLook.look();
};
// Background preparation stops when prepare-ahead is off or this month's budget is reached.
const scheduler = new SessionScheduler(
  store,
  preparer,
  undefined,
  async () => budgetStatus(store.db, await loadConfig(home), store.budgetTimezone()).backgroundAllowed,
  buildPlanner,
);
const fields = createFields(store, streamer, home);
const exams = new StandingExams({ store, streamer, verifier, art });
// Answering a lesson from a phone (PH1): nothing listens on the network until a link is opened.
// OPENMENTE_PHONE_HOST replaces the local network's address (the e2e run uses this computer itself).
// Grading an answer submitted on the phone (PH4) goes through this gateway's own routes (set once it listens).
let self = "";
const phone = new PhoneLinks({
  ...phoneGrading(() => self, token, store),
  webDir,
  questions: (id) => phoneQuestions(store, id),
  note: phoneNote(store),
  // Whether a photo can be read or graded here (PH9): by a model that can see it.
  sees: async (role) => (await visionChain(await loadConfig(home), role, { openrouter: openrouterPrices })).length > 0, ...(process.env.OPENMENTE_PHONE_HOST ? { address: () => process.env.OPENMENTE_PHONE_HOST ?? null } : {}) });
const plugins = new PluginHost();
setPlugins({ store, host: plugins });
// Plugins being written run from a folder, unsigned: never in the shipped app, which is compiled with Bun.
const writing = "Bun" in globalThis ? [] : (process.env.OPENMENTE_PLUGINS ?? "").split(delimiter).filter(Boolean);
// What there is to add is asked for when the learner opens the plugins' page, and by the daily look (below).
const pluginCatalogue = new PluginCatalogue(join(home, "plugins"));
const updateChoices = new UpdateChoices(home);
const pluginShelf = new PluginShelf(join(home, "plugins"), plugins, { writing, catalogue: pluginCatalogue });
// Checking every file of a large plugin takes a moment: the app doesn't wait for it.
void pluginShelf.load();
const server = createGateway({
  plugins, pluginShelf, pluginCatalogue, updateChoices, token, phone, streamer, store, home, fields, exams, transcript: createTranscript(store, streamer, home), verifier, figurePython, preparer, scheduler, lessonQueue, onModelsChanged, ledger, openrouterPrices, art, assessments, ...(webDir ? { webDir } : {}) });
const bound = await listen(server, port);
self = `http://127.0.0.1:${bound}`;
setGatewayHost(`127.0.0.1:${bound}`);

scheduler.start();
lessonQueue.start();
// Catch up on lessons to build ahead soon after the app opens (BA1; the models must be set up).
if (store.currentLearner()) void buildPlanner.tick().catch(() => {});
// CK9: programming problems on pure-math concepts, put on worksheets before the rule was per concept, come off the
// ones not started and never saved as a PDF (a printed sheet keeps its numbering).
store.pruneWorksheets(shownInPractice, ({ goalId, code }) => {
  try {
    return !readdirSync(join(goalDir(home, store.getGoal(goalId).slug), "worksheets")).some((f) => f.endsWith(`-${code}.pdf`));
  } catch {
    return true; // no folder: nothing saved
  }
});
// Reminders go to the desktop shell as OPENMENTE_NOTIFY lines on stdout (shown as native notifications).
const reminders = new Reminders({ store, config: () => loadConfig(home), notify: (r) => process.stdout.write(notifyLine(r)) });
reminders.start();
// New versions of the app and its plugins, looked for once a day unless that is turned off, and not before the app is set up.
const dailyLook = new DailyLook({ catalogue: pluginCatalogue, shelf: pluginShelf, choices: updateChoices, isSetUp: async () => (await loadConfig(home)).models.primary !== undefined });
dailyLook.start();
process.stdout.write(`OPENMENTE_READY ${JSON.stringify({ port: bound, version: VERSION })}\n`);
// The theme chosen in Settings, for the desktop shell to set its window to; again whenever it is changed.
sendThemesTo((line) => process.stdout.write(line));
// A config the setup screen will say is broken isn't a reason to stop: the window then follows the system.
announceTheme(await loadConfig(home).then((c) => c.theme, () => "auto" as const));
console.error(`[gateway] listening on http://127.0.0.1:${bound}${webDir ? ` (web: ${webDir})` : ""}`);
// Only a token made here is printed: the one given is the desktop app's, and its log is kept.
if (tokenMade) console.error(`[gateway] open http://127.0.0.1:${bound}/#t=${token}`);

function shutdown(reason: string): void {
  console.error(`[gateway] shutting down (${reason})`);
  phone.shutdown();
  server.close(() => {
    scheduler.stop();
    lessonQueue.stop();
    reminders.stop();
    dailyLook.stop();
    void verifier.close();
    void figurePython.close();
    void ledger.flush().finally(() => {
      store.close();
      process.exit(0);
    });
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

if (process.env.OPENMENTE_EXIT_ON_STDIN_CLOSE === "1") {
  process.stdin.on("end", () => shutdown("stdin closed"));
  process.stdin.on("error", () => shutdown("stdin error"));
  process.stdin.resume();
}
