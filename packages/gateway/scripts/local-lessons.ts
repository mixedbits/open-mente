/** Explicit simulator snapshot. Read only the current learner's visible, prepared lessons. */
import type { DatabaseSync } from "node:sqlite";

const limit = 1024 * 1024;
type Fields = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown) => (Array.isArray(value) ? value : []);
const strings = (value: unknown) => list(value).filter((v): v is string => typeof v === "string");

const objects = (value: unknown) =>
  list(value).filter((v): v is Fields => v !== null && typeof v === "object" && !Array.isArray(v));

function readable(raw: Fields) {
  const sections = objects(raw.sections).map((s) => {
    const media = [...objects(s.figures), ...objects(s.artworks)];
    const notes = media.map((f) => text(f.caption)).filter(Boolean);
    return {
      heading: text(s.heading),
      body: text(s.body),
      rule: text(s.rule),
      note: [text(s.note), ...(media.length ? ["Images available on desktop.", ...notes] : [])]
        .filter(Boolean)
        .join("\n\n"),
      // Desktop image URLs and resource identifiers do not travel to the simulator.
    };
  });
  return {
    title: text(raw.title),
    intro: text(raw.intro),
    sections,
    standard: text(raw.standard),
    objectives: strings(raw.objectives),
    explore: strings(raw.explore),
    keyIdeas: strings(raw.keyIdeas),
    commonMistakes: strings(raw.commonMistakes),
    stretch: text(raw.stretch),
    tooBig: text(raw.tooBig),
    workedExamples: objects(raw.workedExamples).map((x) => ({
      problem: text(x.problem),
      steps: text(x.steps),
      answer: text(x.answer),
      code: text(x.code),
    })),
    questions: objects(raw.checkQuestions)
      .map((x) => {
        const options =
          x.kind === "choice" ? strings(x.options).map((v, i) => String.fromCharCode(65 + i) + ". " + v) : [];
        return [text(x.question), ...options].join("\n\n");
      })
      .filter(Boolean),
    cards: objects(raw.cards).map((c) => ({ front: text(c.front), back: text(c.back) })),
  };
}

export function snapshot(db: DatabaseSync) {
  const query = db.prepare(`
    SELECT g.id, g.statement, s.status, json_extract(s.assets, '$.lesson') AS lesson,
      CASE WHEN json_valid(s.progress) THEN json_extract(s.progress, '$.step') END AS step
    FROM learners l JOIN goals g ON g.learner_id = l.id JOIN sessions s ON s.goal_id = g.id
    WHERE l.current = 1 AND (SELECT count(*) FROM learners WHERE current = 1) = 1
      AND g.status = 'active' AND g.space = 0 AND s.status IN ('active','ready','done')
      AND CASE WHEN json_valid(s.assets) THEN json_type(s.assets, '$.lesson') = 'object' ELSE 0 END
    ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'ready' THEN 1 ELSE 2 END,
      coalesce(s.started_at, s.prepared_at, s.created_at) DESC, s.id
  `);
  const courses = new Map<string, number>();
  const lessons = [];
  let bytes = 0;
  let remaining = 0;
  for (const row of query.iterate()) {
    if (typeof row.lesson !== "string" || typeof row.id !== "string") continue;
    const lesson = readable(JSON.parse(row.lesson));
    if (!lesson.title || !(lesson.intro || lesson.sections.length || lesson.workedExamples.length)) continue;
    if (!courses.has(row.id)) courses.set(row.id, courses.size);
    const step =
      row.status === "active" && ["warmup", "learn", "check", "practice", "wrapup"].includes(text(row.step))
        ? row.step
        : null;
    const entry = {
      step,
      course: text(row.statement),
      group: courses.get(row.id),
      status: row.status,
      lesson,
    };
    const size = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (size + bytes > limit - 128) {
      remaining++;
      continue;
    }
    bytes += size;
    lessons.push(entry);
  }
  if (!lessons.length) throw new Error("No readable lessons");
  return JSON.stringify({ version: 1, lessons, remaining });
}
