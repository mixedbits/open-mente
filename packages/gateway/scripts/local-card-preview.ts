import type { DatabaseSync } from "node:sqlite";

export function cardPreview(db: DatabaseSync): string {
  const row = db
    .prepare(
      `
      WITH candidates AS (
        SELECT json_object(
          'course', g.statement, 'title', c.title, 'goal', c.mastery_criteria,
          'explanation', 'Review this card.', 'question', k.front, 'answer', k.back
        ) AS payload, k.created_at, k.id
        FROM learners l JOIN goals g ON g.learner_id = l.id
        JOIN concepts c ON c.goal_id = g.id JOIN cards k ON k.concept_id = c.id
        WHERE l.current = 1 AND (SELECT count(*) FROM learners WHERE current = 1) = 1
          AND g.status = 'active' AND g.space = 0
          AND length(trim(c.mastery_criteria)) > 0
          AND length(trim(k.front)) > 0 AND length(trim(k.back)) > 0
      )
      SELECT payload FROM candidates WHERE length(CAST(payload AS BLOB)) <= 350
      ORDER BY created_at DESC, id DESC LIMIT 1
    `,
    )
    .get();
  if (typeof row?.payload !== "string") throw new Error();
  return row.payload;
}
