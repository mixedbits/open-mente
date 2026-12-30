import assert from "node:assert/strict";
import { test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { snapshot } from "./local-lessons.ts";

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE learners (id INTEGER, current INTEGER);
    CREATE TABLE goals (id TEXT, learner_id INTEGER, statement TEXT, status TEXT, space INTEGER);
    CREATE TABLE sessions (id INTEGER PRIMARY KEY, goal_id TEXT, status TEXT, assets TEXT, progress TEXT,
      started_at INTEGER, prepared_at INTEGER, created_at INTEGER);
    INSERT INTO learners VALUES (1,1), (2,0);
    INSERT INTO goals VALUES ('a',1,'Algebra','active',0),('b',2,'Other','active',0),
      ('c',1,'Past','archived',0),('d',1,'Research','active',1);
  `);
  const insert = db.prepare("INSERT INTO sessions(goal_id,status,assets) VALUES (?,?,?)");
  const add = (goal: string, status: string, title: string, intro = "A full lesson") => {
    insert.run(
      goal,
      status,
      JSON.stringify({
        lesson: {
          title,
          intro,
          sections: [{ heading: "First", body: "$x^2$", note: "note", rule: "rule" }],
          checkQuestions: [{ question: "Why?", rubric: "private" }],
          models: ["private"],
        },
        sources: ["private"],
      }),
    );
  };
  return { db, add };
}

test("only the active learner's prepared lesson text leaves the read-only connection", () => {
  const { db, add } = setup();
  try {
    add("a", "done", "Finished");
    add("a", "ready", "Prepared");
    add("a", "active", "Now");
    for (const goal of ["b", "c", "d"]) add(goal, "active", "private");
    for (const state of ["failed", "discarded"]) add("a", state, "private");
    db.exec("PRAGMA query_only = ON");
    const data = snapshot(db);
    assert.ok(!data.includes("private"));
    const { lessons } = JSON.parse(data);
    assert.deepEqual(
      lessons.map((x: { lesson: { title: string } }) => x.lesson.title),
      ["Now", "Prepared", "Finished"],
    );
    assert.equal(lessons[0].lesson.sections[0].body, "$x^2$");
    assert.deepEqual(lessons[0].lesson.questions, ["Why?"]);
  } finally {
    db.close();
  }
});

test("missing or ambiguous learner fails closed", () => {
  const { db, add } = setup();
  try {
    add("a", "active", "Now");
    for (const flag of [0, 1]) {
      db.exec("UPDATE learners SET current = " + flag);
      assert.throws(() => snapshot(db));
    }
  } finally {
    db.close();
  }
});

test("byte budget skips entire oversized lessons and reports omissions", () => {
  const { db, add } = setup();
  try {
    add("a", "active", "Huge", "π".repeat(600000));
    add("a", "ready", "Small");
    const result = snapshot(db);
    assert.ok(Buffer.byteLength(result) <= 1024 * 1024);
    assert.equal(JSON.parse(result).remaining, 1);
    assert.equal(JSON.parse(result).lessons[0].lesson.title, "Small");
  } finally {
    db.close();
  }
});

import { bind, exportFor, mobilePath } from "./local-mobile.ts";

test("a desktop binding cannot follow a learner or workspace switch", () => {
  const { db, add } = setup();
  try {
    add("a", "active", "One");
    add("b", "active", "Two");
    const path = mobilePath("scratch");
    const approval = bind(db, path);
    assert.equal(JSON.parse(exportFor(db, path, approval, "lessons")).lessons.length, 1);
    assert.throws(() => exportFor(db, mobilePath("elsewhere"), approval, "lessons"));
    db.exec("UPDATE learners SET current = 1-current");
    assert.throws(() => exportFor(db, path, approval, "lessons"));
    assert.throws(() => mobilePath(""));
  } finally {
    db.close();
  }
});

test("bad stored rows do not hide valid lessons", () => {
  const { db, add } = setup();
  try {
    db.exec(`INSERT INTO sessions(goal_id,status,assets) VALUES ('a','done','invalid'),
      ('a','active','{"lesson":{"title":"test","sections":[null]}}')`);
    add("a", "active", "Valid");
    assert.equal(JSON.parse(snapshot(db)).lessons.length, 1);
  } finally {
    db.close();
  }
});

test("review cards stay scoped to the same selected learner", () => {
  const { db } = setup();
  try {
    db.exec(`CREATE TABLE concepts (id INTEGER,goal_id TEXT,title TEXT,mastery_criteria TEXT);
      CREATE TABLE cards (id INTEGER,concept_id INTEGER,front TEXT,back TEXT,created_at INTEGER);
      INSERT INTO concepts VALUES (1,'a','test','goal'),(2,'b','hidden','private');
      INSERT INTO cards VALUES (1,1,'test','visible',1),(2,2,'test','private',2)`);
    const approval = bind(db, "scratch");
    assert.equal(JSON.parse(exportFor(db, "scratch", approval, "read-only")).answer, "visible");
    db.exec("UPDATE learners SET current=1-current");
    assert.throws(() => exportFor(db, "scratch", approval, "read-only"));
  } finally {
    db.close();
  }
});

import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("the local watcher ends when the selected learner changes", async () => {
  const home = mkdtempSync(join(tmpdir(), "mobile-switch-"));
  mkdirSync(join(home, "state"));
  const db = new DatabaseSync(mobilePath(home));
  try {
    db.exec("CREATE TABLE learners(id INTEGER, current INTEGER); INSERT INTO learners VALUES(1,1),(2,0)");
    const env = { ...process.env, OPENMENTE_HOME: home, OM_LOCAL_CARD: "lessons" };
    const path = fileURLToPath(new URL("./local-mobile.ts", import.meta.url));
    const approval = execFileSync(process.execPath, [path, "--bind"], { env });
    const child = spawn(process.execPath, [path, "--watch"], { env });
    try {
      child.stdin.write(approval);
      const ready = await once(child.stdout, "data", { signal: AbortSignal.timeout(3000) });
      assert.equal(ready[0].toString(), "ready\n");
      const ended = once(child, "exit", { signal: AbortSignal.timeout(5000) });
      db.exec("UPDATE learners SET current=1-current");
      const [status] = await ended;
      assert.equal(status, 0);
    } finally {
      child.kill();
    }
  } finally {
    db.close();
    rmSync(home, { recursive: true, force: true });
  }
}, 10000);

test("only a known active stage and public choice options are sent", () => {
  const { db, add } = setup();
  try {
    add("a", "active", "Now");
    add("a", "done", "Finished");
    db.exec(`UPDATE sessions SET progress='{"step":"check","attempt":"private"}',
     assets=json_set(assets,'$.lesson.checkQuestions',json('[{"kind":"choice","question":"Choose","options":["one","two"],"answer":"private","correct":0}]'))`);
    const result = snapshot(db);
    const { lessons } = JSON.parse(result);
    assert.equal(lessons[0].step, "check");
    assert.equal(lessons[1].step, null);
    assert.match(lessons[0].lesson.questions[0], /B[.] two/);
    assert.ok(!result.includes("private"));
  } finally {
    db.close();
  }
});
