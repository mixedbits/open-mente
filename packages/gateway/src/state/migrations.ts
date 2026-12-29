/**
 * Forward-only schema migrations. Never edit a shipped migration; append a new one.
 * Times are ISO-8601 UTC strings. IDs are UUIDs except log-style tables (integer rowids).
 */
export const MIGRATIONS: readonly string[] = [
  // 1 — learner model (DESIGN §7)
  `
  CREATE TABLE profile (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    name        TEXT,
    language    TEXT NOT NULL,
    timezone    TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );

  -- Weekly availability. weekday: 0 = Sunday … 6 = Saturday (JS getDay). start: "HH:MM" local time.
  CREATE TABLE slots (
    id       INTEGER PRIMARY KEY,
    weekday  INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start    TEXT NOT NULL CHECK (start GLOB '[0-2][0-9]:[0-5][0-9]'),
    minutes  INTEGER NOT NULL CHECK (minutes BETWEEN 5 AND 720)
  );

  CREATE TABLE goals (
    id                  TEXT PRIMARY KEY,
    slug                TEXT NOT NULL UNIQUE,
    kind                TEXT NOT NULL CHECK (kind IN ('competence','course','exam','skill','maintenance')),
    statement           TEXT NOT NULL,
    why                 TEXT,
    deadline            TEXT,
    weekly_hours        REAL NOT NULL CHECK (weekly_hours > 0),
    self_estimate       TEXT CHECK (self_estimate IN ('new','some','rusty','comfortable')),
    self_estimate_note  TEXT,
    target_level        TEXT NOT NULL CHECK (target_level IN ('familiar','working','proficient','expert')),
    target_note         TEXT,
    mode                TEXT NOT NULL CHECK (mode IN ('relaxed','strict')),
    integrity           TEXT NOT NULL DEFAULT 'feedback' CHECK (integrity IN ('feedback','no_outside_help')),
    language            TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','done','maintenance')),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
  );

  CREATE TABLE concepts (
    id                TEXT PRIMARY KEY,
    goal_id           TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    title             TEXT NOT NULL,
    kind              TEXT NOT NULL DEFAULT 'knowledge' CHECK (kind IN ('knowledge','skill')),
    pack              TEXT NOT NULL,
    mastery_criteria  TEXT NOT NULL,
    est_hours         REAL,
    position          INTEGER NOT NULL DEFAULT 0,
    UNIQUE (goal_id, title)
  );

  -- from_concept is a prerequisite of to_concept. Acyclicity is enforced in code.
  CREATE TABLE prereqs (
    from_concept  TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    to_concept    TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    PRIMARY KEY (from_concept, to_concept),
    CHECK (from_concept <> to_concept)
  );

  CREATE TABLE evidence (
    id            INTEGER PRIMARY KEY,
    concept_id    TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL,
    score         REAL NOT NULL CHECK (score BETWEEN 0 AND 1),
    grader        TEXT NOT NULL CHECK (grader IN ('deterministic','llm','self')),
    note          TEXT,
    artifact_ref  TEXT,
    ts            TEXT NOT NULL
  );
  CREATE INDEX evidence_by_concept ON evidence (concept_id, ts);

  -- Derived from evidence by code (state/mastery.ts); never written by a model.
  CREATE TABLE mastery (
    concept_id      TEXT PRIMARY KEY REFERENCES concepts(id) ON DELETE CASCADE,
    estimate        REAL,
    confidence      REAL NOT NULL,
    evidence_count  INTEGER NOT NULL,
    updated_at      TEXT NOT NULL
  );

  CREATE TABLE misconceptions (
    id           INTEGER PRIMARY KEY,
    concept_id   TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    description  TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
    created_at   TEXT NOT NULL,
    resolved_at  TEXT
  );

  CREATE TABLE cards (
    id          TEXT PRIMARY KEY,
    concept_id  TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    front       TEXT NOT NULL,
    back        TEXT NOT NULL,
    fsrs        TEXT NOT NULL,   -- ts-fsrs Card as JSON
    due         TEXT NOT NULL,
    created_at  TEXT NOT NULL
  );
  CREATE INDEX cards_by_due ON cards (due);

  CREATE TABLE review_log (
    id        INTEGER PRIMARY KEY,
    card_id   TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    rating    INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),
    ts        TEXT NOT NULL,
    fsrs_log  TEXT NOT NULL
  );

  CREATE TABLE journal (
    id       INTEGER PRIMARY KEY,
    goal_id  TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    ts       TEXT NOT NULL,
    kind     TEXT NOT NULL,
    text     TEXT NOT NULL
  );
  CREATE INDEX journal_by_goal ON journal (goal_id, ts);
  `,

  // 2 — planner: anchors (syllabus etc.), plan drafts, milestones (DESIGN §8.2)
  `
  CREATE TABLE sources (
    id          INTEGER PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('syllabus','exam_spec','notes')),
    title       TEXT NOT NULL,
    text        TEXT NOT NULL,
    created_at  TEXT NOT NULL
  );

  -- Every generated roadmap is kept; at most one per goal is approved.
  CREATE TABLE plans (
    id           INTEGER PRIMARY KEY,
    goal_id      TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    status       TEXT NOT NULL CHECK (status IN ('draft','approved','discarded')),
    body         TEXT NOT NULL,   -- StoredPlan JSON (draft, timeFit, model, attempts, feedback)
    created_at   TEXT NOT NULL,
    approved_at  TEXT
  );
  CREATE UNIQUE INDEX one_approved_plan ON plans (goal_id) WHERE status = 'approved';

  CREATE TABLE milestones (
    id          TEXT PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    checkpoint  TEXT NOT NULL,
    position    INTEGER NOT NULL
  );

  CREATE TABLE milestone_concepts (
    milestone_id  TEXT NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
    concept_id    TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    PRIMARY KEY (milestone_id, concept_id)
  );

  ALTER TABLE concepts ADD COLUMN anchor_ref TEXT;
  ALTER TABLE concepts ADD COLUMN enrichment INTEGER NOT NULL DEFAULT 0;
  `,

  // 3 — practice items (packs) and attempts (DESIGN §9)
  `
  CREATE TABLE items (
    id          TEXT PRIMARY KEY,
    concept_id  TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    pack        TEXT NOT NULL,
    type        TEXT NOT NULL,
    body        TEXT NOT NULL,   -- the full verified item (answer, check, reference, tests) as JSON
    difficulty  INTEGER NOT NULL,
    model       TEXT,
    created_at  TEXT NOT NULL,
    retired_at  TEXT
  );
  CREATE INDEX items_by_concept ON items (concept_id, created_at);

  CREATE TABLE attempts (
    id        INTEGER PRIMARY KEY,
    item_id   TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    kind      TEXT NOT NULL CHECK (kind IN ('answer','reveal')),
    response  TEXT,
    score     REAL NOT NULL CHECK (score BETWEEN 0 AND 1),
    correct   INTEGER NOT NULL,
    feedback  TEXT,
    ts        TEXT NOT NULL
  );
  CREATE INDEX attempts_by_item ON attempts (item_id, ts);
  `,

  // 4 — study sessions and tutor conversations (DESIGN §8.3–8.4)
  `
  CREATE TABLE sessions (
    id           TEXT PRIMARY KEY,
    goal_id      TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    status       TEXT NOT NULL CHECK (status IN ('preparing','ready','active','done','discarded','failed')),
    inputs_hash  TEXT NOT NULL,   -- what the session was built from; a mismatch means it's stale
    blueprint    TEXT NOT NULL,   -- JSON, decided by code
    assets       TEXT,            -- JSON: lesson, practice item ids
    progress     TEXT,            -- JSON: step, check results, review count
    error        TEXT,
    summary      TEXT,
    created_at   TEXT NOT NULL,
    prepared_at  TEXT,
    started_at   TEXT,
    ended_at     TEXT
  );
  CREATE INDEX sessions_by_goal ON sessions (goal_id, created_at);

  CREATE TABLE tutor_messages (
    id          INTEGER PRIMARY KEY,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    role        TEXT NOT NULL CHECK (role IN ('user','assistant')),
    text        TEXT NOT NULL,
    ts          TEXT NOT NULL
  );
  `,
  // 5 — model call ledger for cost & token tracking (DESIGN §13). goal/session ids are plain
  // text, not foreign keys: spending history outlives a deleted goal.
  `
  CREATE TABLE model_calls (
    id           INTEGER PRIMARY KEY,
    ts           TEXT NOT NULL,
    purpose      TEXT,
    role         TEXT,
    provider     TEXT NOT NULL,
    model        TEXT NOT NULL,
    input        INTEGER NOT NULL DEFAULT 0,
    output       INTEGER NOT NULL DEFAULT 0,
    cache_read   INTEGER NOT NULL DEFAULT 0,
    cache_write  INTEGER NOT NULL DEFAULT 0,
    duration_ms  INTEGER NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('ok','error','cancelled')),
    fallback     INTEGER NOT NULL DEFAULT 0,
    background   INTEGER NOT NULL DEFAULT 0,
    goal_id      TEXT,
    session_id   TEXT,
    cost_usd     REAL,            -- NULL: no price known for this model at call time
    price_source TEXT             -- builtin | openrouter | custom | local
  );
  CREATE INDEX model_calls_by_ts ON model_calls (ts);
  CREATE INDEX model_calls_by_goal ON model_calls (goal_id, ts);
  CREATE INDEX model_calls_by_session ON model_calls (session_id);
  `,
  // 6 — second opinions on model-graded answers (P2, decided 2026-12-01). One per attempt; the
  // re-grade replaces the attempt's score and, for a counted first attempt, its evidence.
  `
  ALTER TABLE attempts ADD COLUMN model TEXT;   -- who graded a model-graded answer
  CREATE TABLE appeals (
    id              INTEGER PRIMARY KEY,
    attempt_id      INTEGER NOT NULL UNIQUE REFERENCES attempts(id) ON DELETE CASCADE,
    reason          TEXT,
    original_score  REAL NOT NULL,
    score           REAL NOT NULL CHECK (score BETWEEN 0 AND 1),
    correct         INTEGER NOT NULL,
    feedback        TEXT NOT NULL,
    model           TEXT,
    ts              TEXT NOT NULL
  );
  `,
  // 7 — artworks for the visual-art pack (P2b, D23): museum public-domain records and the
  // learner's own images. Facts come from the museum or the learner, never a model.
  `
  CREATE TABLE artworks (
    id          TEXT PRIMARY KEY,          -- "aic-16568", "met-437133", "upload-<sha256 prefix>"
    source      TEXT NOT NULL CHECK (source IN ('aic','met','upload')),
    source_id   TEXT NOT NULL,
    title       TEXT NOT NULL,
    artist      TEXT,
    date_text   TEXT,
    year_start  INTEGER,
    year_end    INTEGER,
    medium      TEXT,
    credit      TEXT NOT NULL,
    image_url   TEXT,                      -- museum images: downloaded on first use
    page_url    TEXT,
    image_file  TEXT,                      -- under ~/.openmente/images/
    goal_id     TEXT REFERENCES goals(id) ON DELETE CASCADE,  -- uploads belong to a goal
    created_at  TEXT NOT NULL
  );
  CREATE INDEX artworks_by_goal ON artworks (goal_id, created_at);
  `,
  // 8 — reminders already sent (P3), so each fires once: "session:<slot start>", "reviews:<local date>".
  `
  CREATE TABLE reminders_sent (
    key   TEXT PRIMARY KEY,
    ts    TEXT NOT NULL
  );
  `,
  // 9 — assessments (M6): the starting-point check (placement) and checkpoint exams per milestone.
  `
  ALTER TABLE concepts ADD COLUMN placed_at TEXT;     -- placed out by the starting-point check
  ALTER TABLE milestones ADD COLUMN passed_at TEXT;   -- checkpoint passed (or every concept placed)
  ALTER TABLE items ADD COLUMN assessment_id TEXT;    -- made for an assessment: exam rules apply while it's open
  CREATE TABLE assessments (
    id            TEXT PRIMARY KEY,
    goal_id       TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL CHECK (kind IN ('diagnostic','checkpoint')),
    milestone_id  TEXT REFERENCES milestones(id) ON DELETE CASCADE,
    status        TEXT NOT NULL CHECK (status IN ('preparing','open','done','abandoned')),
    concept_ids   TEXT NOT NULL,   -- JSON array
    result        TEXT,            -- JSON: per-concept scores, placed, passed
    score         REAL,
    created_at    TEXT NOT NULL,
    finished_at   TEXT
  );
  CREATE INDEX assessments_by_goal ON assessments (goal_id, created_at);
  -- Existing goals: a milestone already fully mastered counts as passed, so strict goals aren't
  -- suddenly locked behind checkpoints they had no way to take.
  UPDATE milestones SET passed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE NOT EXISTS (
    SELECT 1 FROM milestone_concepts mc LEFT JOIN mastery m ON m.concept_id = mc.concept_id
    WHERE mc.milestone_id = milestones.id AND NOT (COALESCE(m.estimate, 0) >= 0.8 AND m.confidence >= 0.6)
  ) AND EXISTS (SELECT 1 FROM milestone_concepts mc WHERE mc.milestone_id = milestones.id);
  `,
  // 10 — the learner's pledge before an assessment (M6b): strict mode or "no outside help".
  `
  ALTER TABLE assessments ADD COLUMN pledged_at TEXT;
  `,
  // 11 — fields and ladders (K1, DESIGN §13a): every concept gets a subfield of a fixed top-level
  // field; each subfield has a ladder and, per rung, a capability statement and syllabus entries
  // anchored to real curricula. Concepts map onto entries: an entry is the unit standing counts, so
  // a concept shared by two goals counts once.
  `
  CREATE TABLE subfields (
    id          TEXT PRIMARY KEY,
    field       TEXT NOT NULL,
    name        TEXT NOT NULL,
    ladder      TEXT NOT NULL,
    created_at  TEXT NOT NULL
  );
  CREATE UNIQUE INDEX subfields_by_name ON subfields (field, name COLLATE NOCASE);
  ALTER TABLE concepts ADD COLUMN subfield_id TEXT REFERENCES subfields(id);
  ALTER TABLE concepts ADD COLUMN syllabus_mapped_at TEXT;
  CREATE TABLE rungs (
    subfield_id TEXT NOT NULL REFERENCES subfields(id) ON DELETE CASCADE,
    rung        INTEGER NOT NULL,
    capability  TEXT NOT NULL,
    model       TEXT,
    PRIMARY KEY (subfield_id, rung)
  );
  CREATE TABLE syllabus_entries (
    id          INTEGER PRIMARY KEY,
    subfield_id TEXT NOT NULL REFERENCES subfields(id) ON DELETE CASCADE,
    rung        INTEGER NOT NULL,
    position    INTEGER NOT NULL,
    text        TEXT NOT NULL
  );
  CREATE INDEX syllabus_by_subfield ON syllabus_entries (subfield_id, rung, position);
  CREATE TABLE syllabus_matches (
    entry_id    INTEGER NOT NULL REFERENCES syllabus_entries(id) ON DELETE CASCADE,
    concept_id  TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    coverage    TEXT NOT NULL CHECK (coverage IN ('full','part')),  -- the whole entry, or a substantial part of it
    PRIMARY KEY (entry_id, concept_id)
  );
  CREATE INDEX syllabus_matches_by_concept ON syllabus_matches (concept_id);
  `,
  // 12 — standing held per subfield (K2): the highest rung reached, kept when mastery decays below
  // it (shown as rusty, never silently lowered). examined_* is filled by standing exams (K3).
  `
  CREATE TABLE standing (
    subfield_id    TEXT PRIMARY KEY REFERENCES subfields(id) ON DELETE CASCADE,
    held_rung      INTEGER NOT NULL,
    reached_at     TEXT NOT NULL,
    examined_rung  INTEGER,
    examined_at    TEXT
  );
  `,
  // 13 — standing exams (K3): confirm a rung with a mixed, timed, closed-book exam over its syllabus.
  // Its items carry the exam's id in items.assessment_id, so exam rules apply while it's open.
  `
  CREATE TABLE standing_exams (
    id           TEXT PRIMARY KEY,
    subfield_id  TEXT NOT NULL REFERENCES subfields(id) ON DELETE CASCADE,
    rung         INTEGER NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('preparing','open','grading','done','abandoned')),
    concept_ids  TEXT NOT NULL,   -- JSON array
    minutes      INTEGER NOT NULL,
    opened_at    TEXT,
    deadline     TEXT,            -- answers after this count as unanswered
    closed_at    TEXT,            -- when the learner finished: answers after this don't count either
    result       TEXT,            -- JSON
    score        REAL,
    pledged_at   TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    finished_at  TEXT
  );
  CREATE INDEX standing_exams_by_subfield ON standing_exams (subfield_id, created_at);
  `,
  // 14 — the Researcher rung is confirmed by original work (K3b): one open problem, not an exam.
  `
  ALTER TABLE standing_exams ADD COLUMN kind TEXT NOT NULL DEFAULT 'exam' CHECK (kind IN ('exam','original_work'));
  `,
  // 15 — the field tutors' transcript (K4): short facts about the learner, each with its source.
  // field NULL = a general fact about the learner, shared by every field's tutor. What the learner
  // has proven (standing, exams, mastered entries) isn't stored here: it's read from the tables above.
  `
  CREATE TABLE transcript_facts (
    id          INTEGER PRIMARY KEY,
    field       TEXT,
    kind        TEXT NOT NULL CHECK (kind IN ('mistake','works','prefers','note')),
    text        TEXT NOT NULL,
    session_id  TEXT,
    goal_id     TEXT REFERENCES goals(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL
  );
  CREATE INDEX transcript_by_field ON transcript_facts (field, created_at);
  `,
  // 16 — the learner's library (N1, DESIGN §13b): the sources they learn from, attached to concepts.
  // Separate from `sources` (one pasted syllabus / exam spec / notes per goal, which the planner reads
  // whole). status 'suggested' = proposed by the tutor, not used until the learner confirms it.
  `
  CREATE TABLE library_sources (
    id          INTEGER PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('text','paper','video','site','person','tool')),
    title       TEXT NOT NULL,
    url         TEXT,
    note        TEXT,
    excerpt     TEXT,            -- pasted text: material to read and to check facts against, never instruction
    status      TEXT NOT NULL CHECK (status IN ('active','suggested')),
    created_at  TEXT NOT NULL
  );
  CREATE INDEX library_by_goal ON library_sources (goal_id, created_at);
  CREATE TABLE source_concepts (
    source_id   INTEGER NOT NULL REFERENCES library_sources(id) ON DELETE CASCADE,
    concept_id  TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    locator     TEXT,            -- where in the source: "ch. 3", "12:30–20:00"
    assign      INTEGER NOT NULL DEFAULT 0,  -- sessions on this concept assign this reading instead of a model-written lesson
    PRIMARY KEY (source_id, concept_id)
  );
  CREATE INDEX source_concepts_by_concept ON source_concepts (concept_id);
  `,
  // 17 — connection questions (N2, DESIGN §13b): a question linking two concepts the learner has
  // mastered. Its answer is evidence for the LINK only: it lives here, never in `evidence`, so a weak
  // link can't lower either concept's mastery or standing. status 'none': the model found no
  // genuine connection (or the learner skipped the pair), so the pair isn't asked again.
  `
  CREATE TABLE connections (
    id              INTEGER PRIMARY KEY,
    concept_a       TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    concept_b       TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    status          TEXT NOT NULL CHECK (status IN ('open','answered','none')),
    question        TEXT,
    rubric          TEXT,            -- JSON array
    reference       TEXT,            -- a model answer, shown after answering
    model           TEXT,
    created_at      TEXT NOT NULL,
    response        TEXT,
    score           REAL CHECK (score BETWEEN 0 AND 1),
    feedback        TEXT,
    grader_model    TEXT,
    answered_at     TEXT,
    original_score  REAL,            -- before a second opinion
    appeal_model    TEXT,
    appealed_at     TEXT
  );
  CREATE INDEX connections_by_pair ON connections (concept_a, concept_b);
  `,
  // 18 — vetting sources (N4, DESIGN §13b): the learner's assessment of a source before relying on
  // it, graded by rubric. One per source (assessing again replaces it). It is recorded with the
  // source and is evidence for no concept.
  `
  CREATE TABLE source_assessments (
    source_id       INTEGER PRIMARY KEY REFERENCES library_sources(id) ON DELETE CASCADE,
    response        TEXT NOT NULL,
    score           REAL NOT NULL CHECK (score BETWEEN 0 AND 1),
    feedback        TEXT NOT NULL,
    grader_model    TEXT,
    answered_at     TEXT NOT NULL,
    original_score  REAL,
    appeal_model    TEXT,
    appealed_at     TEXT
  );
  `,
  // 19 — which feature a model call served (U2): the standing and connected-learning features each
  // make calls of ordinary kinds (writing questions, grading), so the kind of job alone can't say
  // what standing exams or connection questions cost. NULL = core learning (plans, sessions, practice).
  `
  ALTER TABLE model_calls ADD COLUMN feature TEXT;
  CREATE INDEX model_calls_by_feature ON model_calls (feature, ts);
  `,
  // 20 — explanations you keep (F4, DESIGN §13c): the learner's best explanation of each concept, from
  // teach-backs and re-explanations. last_explained_at drives "explain it again from memory".
  `
  CREATE TABLE explanations (
    concept_id         TEXT PRIMARY KEY REFERENCES concepts(id) ON DELETE CASCADE,
    text               TEXT NOT NULL,
    score              REAL NOT NULL CHECK (score BETWEEN 0 AND 1),
    source             TEXT NOT NULL CHECK (source IN ('teach','review')),
    updated_at         TEXT NOT NULL,
    last_explained_at  TEXT NOT NULL
  );
  `,
  // 21 — raising the target of a goal with a roadmap (G2, DESIGN D46): the planner proposes additions,
  // the learner reviews them, and approving appends them (the goal's target changes then, not before).
  `
  CREATE TABLE plan_extensions (
    id            INTEGER PRIMARY KEY,
    goal_id       TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    status        TEXT NOT NULL CHECK (status IN ('draft','approved','discarded')),
    target_level  TEXT NOT NULL,
    target_note   TEXT,
    body          TEXT NOT NULL,   -- { extension, model, attempts, feedback }
    created_at    TEXT NOT NULL,
    approved_at   TEXT
  );
  `,
  // 22 — lowering the target (G2b, DESIGN D47): concepts beyond the new level become optional. They
  // keep their evidence and can still be studied, but leave the required roadmap.
  `
  ALTER TABLE concepts ADD COLUMN optional INTEGER NOT NULL DEFAULT 0;
  `,
  // 23 — sub-goals (H2, DESIGN D57): a goal can expand one concept of another goal. It is a full goal
  // (own roadmap, sessions, checkpoints); the parent concept's progress is read from it. `context` is
  // what the learner said the topic should cover, for its planner. One sub-goal per concept.
  `
  ALTER TABLE goals ADD COLUMN parent_goal_id TEXT REFERENCES goals(id) ON DELETE CASCADE;
  ALTER TABLE goals ADD COLUMN parent_concept_id TEXT REFERENCES concepts(id) ON DELETE CASCADE;
  ALTER TABLE goals ADD COLUMN context TEXT;
  CREATE UNIQUE INDEX one_subgoal_per_concept ON goals (parent_concept_id) WHERE parent_concept_id IS NOT NULL;
  `,
  // 24 — big topics (H3, DESIGN D57): the planner marks an item that is a whole subject in itself.
  // It isn't taught in this goal's sessions; reaching it offers "Plan this topic" (a sub-goal).
  `
  ALTER TABLE concepts ADD COLUMN big INTEGER NOT NULL DEFAULT 0;
  `,
  // 25 — notebooks (NB1, DESIGN D53/D55): the learner's notes, kept in the app. One notebook per goal
  // and a general one. A note is the editor's document plus its plain text (search, the tutor). A
  // deleted goal's notebook stays (goal_id becomes NULL) so its notes aren't lost.
  `
  CREATE TABLE notebooks (
    id           INTEGER PRIMARY KEY,
    general      INTEGER NOT NULL DEFAULT 0,
    goal_id      TEXT REFERENCES goals(id) ON DELETE SET NULL,
    title        TEXT NOT NULL,
    tutor_reads  INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL
  );
  CREATE UNIQUE INDEX one_general_notebook ON notebooks (general) WHERE general = 1;
  CREATE UNIQUE INDEX one_notebook_per_goal ON notebooks (goal_id) WHERE goal_id IS NOT NULL;
  CREATE TABLE notes (
    id           INTEGER PRIMARY KEY,
    notebook_id  INTEGER NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
    title        TEXT NOT NULL DEFAULT '',
    doc          TEXT NOT NULL,   -- the editor's document (JSON)
    text         TEXT NOT NULL,   -- its plain text
    quote        TEXT,            -- a highlighted passage (quote card)
    origin       TEXT,            -- { kind, label, sessionId?, conceptId?, resourceId? }
    tutor_reads  INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
  );
  CREATE INDEX notes_by_notebook ON notes (notebook_id, updated_at);
  `,
  // 26 — the reader (RD1, DESIGN §13d, D52): a saved copy of a web article (or pasted text), as plain
  // blocks, with when it was retrieved. One per resource; reading, highlights and quotes use it.
  `
  CREATE TABLE snapshots (
    source_id     INTEGER PRIMARY KEY REFERENCES library_sources(id) ON DELETE CASCADE,
    url           TEXT,
    title         TEXT NOT NULL,
    byline        TEXT,
    site          TEXT,
    published     TEXT,
    retrieved_at  TEXT NOT NULL,
    via           TEXT NOT NULL CHECK (via IN ('link','paste')),
    blocks        TEXT NOT NULL,   -- [{ type, text }]
    words         INTEGER NOT NULL
  );
  `,
  // 27 — search (RD1b; removed, see 35): passages of saved copies and notes, each with a vector from the local model
  // (NULL until it's computed). `hash` tells a changed passage from an unchanged one; `model` names
  // the model the vector came from (another model's vectors aren't comparable and are recomputed).
  `
  CREATE TABLE search_passages (
    id       INTEGER PRIMARY KEY,
    kind     TEXT NOT NULL CHECK (kind IN ('snapshot','note')),
    ref_id   INTEGER NOT NULL,
    seq      INTEGER NOT NULL,
    heading  TEXT,
    text     TEXT NOT NULL,
    hash     TEXT NOT NULL,
    model    TEXT,
    vector   BLOB
  );
  CREATE INDEX search_passages_by_ref ON search_passages (kind, ref_id);
  `,
  // 28 — figures of a saved copy (RS0, DESIGN §13e): the images an article shows, kept with the copy
  // so the reader never loads anything from the web. A figure block names its image by `seq`.
  `
  CREATE TABLE snapshot_images (
    source_id  INTEGER NOT NULL REFERENCES library_sources(id) ON DELETE CASCADE,
    seq        INTEGER NOT NULL,
    type       TEXT NOT NULL,
    data       BLOB NOT NULL,
    PRIMARY KEY (source_id, seq)
  );
  `,
  // 29 — research spaces (RS1, DESIGN §13e, D62): a goal that owns its material. `depth` is how deeply
  // the learner chose to understand it (it sets the target the path is planned for).
  `
  ALTER TABLE goals ADD COLUMN space INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE goals ADD COLUMN depth TEXT CHECK (depth IN ('gist','conversational','working','expert'));
  `,
  // 30 — the notebook at the center of a space (RS2, DESIGN §13e): a note can be a question the learner
  // still has (open until they mark it answered) or their own explanation, kept from a written answer.
  `
  ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note','question','explanation'));
  ALTER TABLE notes ADD COLUMN answered INTEGER NOT NULL DEFAULT 0;
  `,
  // 31 — the tutor beside a space's document (RN2, DESIGN §13e, D66): one running conversation per
  // space. `quote` is the passage a question was about; `data` holds a reply's sentences, each with
  // the words of the document it rests on (or none: the tutor's own explanation).
  `
  CREATE TABLE space_messages (
    id         INTEGER PRIMARY KEY,
    goal_id    TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('user','tutor')),
    text       TEXT NOT NULL,
    quote      TEXT,
    data       TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX space_messages_by_goal ON space_messages (goal_id, id);
  `,
  // 32 — goals a tutor suggested (D67): an ordinary goal remembers the goal or research space whose
  // tutor suggested it. A link of its own, not the parent link of a sub-goal: deleting where it came
  // from leaves the goal.
  `
  ALTER TABLE goals ADD COLUMN suggested_from TEXT REFERENCES goals(id) ON DELETE SET NULL;
  `,
  // 33 — goals recommended for a research space's document (RN3b): the last ones asked for, kept
  // so the Goals tab shows them again without another call.
  `
  CREATE TABLE space_recommendations (
    goal_id    TEXT PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE,
    data       TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // 34 — a goal started from a research space (RN3c): its copy of the space's document, and the
  // sections of it the goal is about. Every concept of the goal's roadmap cites those sections.
  `
  ALTER TABLE library_sources ADD COLUMN sections TEXT;
  `,
  // 35 — search is removed: its passages and their vectors were derived from the saved copies and
  // notes, which stay.
  `
  DROP TABLE search_passages;
  `,
  // 36 — a work a tutor names (D89): Wikimedia Commons as a third source of artworks (the table is
  // made again, because a CHECK can't be changed), and what was looked up, so the same work is
  // shown again without asking anyone (artwork_id NULL: it wasn't found when last looked for).
  `
  CREATE TABLE artworks_next (
    id          TEXT PRIMARY KEY,          -- "aic-16568", "met-437133", "commons-<page id>", "upload-<sha256 prefix>"
    source      TEXT NOT NULL CHECK (source IN ('aic','met','upload','commons')),
    source_id   TEXT NOT NULL,
    title       TEXT NOT NULL,
    artist      TEXT,
    date_text   TEXT,
    year_start  INTEGER,
    year_end    INTEGER,
    medium      TEXT,
    credit      TEXT NOT NULL,
    image_url   TEXT,
    page_url    TEXT,
    image_file  TEXT,
    goal_id     TEXT REFERENCES goals(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL
  );
  INSERT INTO artworks_next (id, source, source_id, title, artist, date_text, year_start, year_end, medium, credit, image_url, page_url, image_file, goal_id, created_at)
    SELECT id, source, source_id, title, artist, date_text, year_start, year_end, medium, credit, image_url, page_url, image_file, goal_id, created_at FROM artworks;
  DROP TABLE artworks;
  ALTER TABLE artworks_next RENAME TO artworks;
  CREATE INDEX artworks_by_goal ON artworks (goal_id, created_at);
  CREATE TABLE artwork_lookups (
    key        TEXT PRIMARY KEY,           -- the artist and title asked for, folded
    artwork_id TEXT REFERENCES artworks(id) ON DELETE SET NULL,
    looked_at  TEXT NOT NULL
  );
  `,
  // 37 — a concept that was mastered stays mastered through a slip (D92): when it was, kept until
  // recent work falls away (mastery.ts `stillHeld`).
  `
  ALTER TABLE mastery ADD COLUMN mastered_at TEXT;
  `,
  // 38 — the same concept in two goals (D93): a concept that is studied in another goal points to
  // the concept it is there. If that one goes (its goal deleted, its roadmap started over), this
  // one is its goal's own again.
  `
  ALTER TABLE concepts ADD COLUMN same_as TEXT REFERENCES concepts(id) ON DELETE SET NULL;
  CREATE INDEX concepts_by_same_as ON concepts (same_as);
  `,
  // 39 — the tutor on a goal's page (D94): its conversation, and with a reply the roadmap changes it
  // proposed (in `data`), which the learner applies or puts aside.
  `
  CREATE TABLE goal_messages (
    id         INTEGER PRIMARY KEY,
    goal_id    TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('user','tutor')),
    text       TEXT NOT NULL,
    data       TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX goal_messages_by_goal ON goal_messages (goal_id, id);
  `,
  // 40 — a topic covered by a goal the learner already has (D96): the concept points at that goal,
  // which stays a goal of its own (and can cover a topic in several goals). Deleting it leaves the
  // topic as it was before (a big topic without a roadmap, or an ordinary concept).
  `
  ALTER TABLE concepts ADD COLUMN covered_by TEXT REFERENCES goals(id) ON DELETE SET NULL;
  CREATE INDEX concepts_by_covered_by ON concepts (covered_by);
  -- What the tutor said, when asked, about which of the learner's goals fit a topic.
  CREATE TABLE topic_fits (
    concept_id TEXT PRIMARY KEY REFERENCES concepts(id) ON DELETE CASCADE,
    body       TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // 41 — a goal's course document (D97): a PDF read in the learner's browser, kept here as text page
  // by page and as its figures (image files under <home>/figures). One document a goal.
  `
  CREATE TABLE documents (
    goal_id    TEXT PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE document_pages (
    goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    page    INTEGER NOT NULL,
    text    TEXT NOT NULL,
    PRIMARY KEY (goal_id, page)
  );
  CREATE TABLE figures (
    id         TEXT PRIMARY KEY,
    goal_id    TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    page       INTEGER NOT NULL,
    caption    TEXT NOT NULL,
    width      INTEGER NOT NULL,
    height     INTEGER NOT NULL,
    file       TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX figures_by_goal ON figures (goal_id, page);
  `,
  // 42 — how much a piece of evidence counts beside its grader's weight (D102): a multiple-choice
  // answer counts half. Evidence recorded before this counts as it did.
  `
  ALTER TABLE evidence ADD COLUMN weight REAL NOT NULL DEFAULT 1;
  `,
  // 43 — learners (D99, LR1): the app holds any number of learners, of any age. The single profile
  // row becomes the first learner; a student is another row, not a special case. Every goal belongs
  // to one learner, and so does what is kept across goals: study times, standing and its exams, the
  // tutors' transcript, notebooks, and each model call. Ladders (subfields, rungs, syllabus entries)
  // stay shared. `current` marks the learner the app is showing (one at a time).
  //
  // goals.learner_id can't be declared NOT NULL without rebuilding goals, and dropping goals would
  // delete everything that hangs on it (foreign keys are on, inside the migration's transaction):
  // two triggers refuse a goal without a learner instead.
  `
  CREATE TABLE learners (
    id          TEXT PRIMARY KEY,
    name        TEXT,
    language    TEXT NOT NULL,
    timezone    TEXT NOT NULL,
    grade       TEXT CHECK (grade IS NULL OR grade IN ('K','1','2','3','4','5','6','7','8','9','10','11','12')),
    current     INTEGER NOT NULL DEFAULT 0 CHECK (current IN (0, 1)),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );
  CREATE UNIQUE INDEX one_current_learner ON learners (current) WHERE current = 1;
  INSERT INTO learners (id, name, language, timezone, current, created_at, updated_at)
    SELECT lower(hex(randomblob(16))), name, language, timezone, 1, updated_at, updated_at FROM profile WHERE id = 1;
  -- Goals made with no profile (through the store or a script, never the app): they still get a learner.
  INSERT INTO learners (id, name, language, timezone, current, created_at, updated_at)
    SELECT lower(hex(randomblob(16))), NULL, g.language, 'UTC', 1, g.created_at, g.created_at FROM goals g
    WHERE NOT EXISTS (SELECT 1 FROM learners) ORDER BY g.created_at LIMIT 1;
  DROP TABLE profile;

  ALTER TABLE slots ADD COLUMN learner_id TEXT REFERENCES learners(id) ON DELETE CASCADE;
  UPDATE slots SET learner_id = (SELECT id FROM learners LIMIT 1);
  DELETE FROM slots WHERE learner_id IS NULL;

  ALTER TABLE goals ADD COLUMN learner_id TEXT REFERENCES learners(id);
  UPDATE goals SET learner_id = (SELECT id FROM learners LIMIT 1);
  CREATE INDEX goals_by_learner ON goals (learner_id);
  CREATE TRIGGER goals_need_learner_insert BEFORE INSERT ON goals WHEN NEW.learner_id IS NULL
    BEGIN SELECT RAISE(ABORT, 'a goal needs a learner'); END;
  CREATE TRIGGER goals_need_learner_update BEFORE UPDATE OF learner_id ON goals WHEN NEW.learner_id IS NULL
    BEGIN SELECT RAISE(ABORT, 'a goal needs a learner'); END;

  -- Standing is held per learner and subfield (nothing references this table, so it is rebuilt).
  CREATE TABLE standing_next (
    learner_id     TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
    subfield_id    TEXT NOT NULL REFERENCES subfields(id) ON DELETE CASCADE,
    held_rung      INTEGER NOT NULL,
    reached_at     TEXT NOT NULL,
    examined_rung  INTEGER,
    examined_at    TEXT,
    PRIMARY KEY (learner_id, subfield_id)
  );
  INSERT INTO standing_next (learner_id, subfield_id, held_rung, reached_at, examined_rung, examined_at)
    SELECT (SELECT id FROM learners LIMIT 1), subfield_id, held_rung, reached_at, examined_rung, examined_at FROM standing
    WHERE EXISTS (SELECT 1 FROM learners);
  DROP TABLE standing;
  ALTER TABLE standing_next RENAME TO standing;

  ALTER TABLE standing_exams ADD COLUMN learner_id TEXT REFERENCES learners(id) ON DELETE CASCADE;
  UPDATE standing_exams SET learner_id = (SELECT id FROM learners LIMIT 1);

  ALTER TABLE transcript_facts ADD COLUMN learner_id TEXT REFERENCES learners(id) ON DELETE CASCADE;
  UPDATE transcript_facts SET learner_id = (SELECT id FROM learners LIMIT 1);

  -- Every notebook has a learner: a goal's, the general one (one per learner now), and one kept after its goal was deleted.
  ALTER TABLE notebooks ADD COLUMN learner_id TEXT REFERENCES learners(id) ON DELETE CASCADE;
  UPDATE notebooks SET learner_id = (SELECT id FROM learners LIMIT 1);
  DROP INDEX one_general_notebook;
  CREATE UNIQUE INDEX one_general_notebook ON notebooks (learner_id) WHERE general = 1;

  -- Plain text, like goal_id: the ledger outlives what it names.
  ALTER TABLE model_calls ADD COLUMN learner_id TEXT;
  UPDATE model_calls SET learner_id = (SELECT id FROM learners LIMIT 1);
  `,
  // 44 — a goal's own grade (D100, LR2): the grade its lessons are written for, when it isn't its
  // learner's (a grade-4 student on grade-6 material; an adult who wants a subject as grade 8 meets it).
  // NULL: the learner's grade.
  `
  ALTER TABLE goals ADD COLUMN grade TEXT CHECK (grade IS NULL OR grade IN ('K','1','2','3','4','5','6','7','8','9','10','11','12'));
  `,
  // 45 — worksheets (D103, WS1): a named, ordered set of practice items of one goal, made together to
  // be done together (on screen now; as a PDF and from paper later). Its items are ordinary proven
  // items of their concepts; while they belong to a worksheet they are answered there, not in practice.
  // `code` is short and printed on the sheet, to find it again.
  `
  CREATE TABLE worksheets (
    id          TEXT PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    code        TEXT NOT NULL UNIQUE,
    title       TEXT NOT NULL,
    asked       INTEGER,          -- how many problems were asked for (the checker may let fewer through)
    created_at  TEXT NOT NULL
  );
  CREATE INDEX worksheets_by_goal ON worksheets (goal_id, created_at);
  CREATE TABLE worksheet_items (
    worksheet_id TEXT NOT NULL REFERENCES worksheets(id) ON DELETE CASCADE,
    item_id      TEXT NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
    position     INTEGER NOT NULL,
    PRIMARY KEY (worksheet_id, item_id)
  );
  `,
  // 46 — the lesson queue (QU1): lessons the learner asked to have built, one after another, while they do
  // anything else. A lesson the queue built waits "on the shelf" (sessions.shelved): ready, but not the goal's
  // current lesson and never discarded as stale or superseded, until the learner starts it.
  `
  ALTER TABLE sessions ADD COLUMN shelved INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE lesson_queue (
    id          TEXT PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    concept_id  TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    context     TEXT,             -- what the learner asked the lesson to focus on
    position    REAL NOT NULL,    -- the order lessons are built in
    state       TEXT NOT NULL CHECK (state IN ('waiting','building','ready','failed')),
    stage       TEXT,             -- while building: planning, lesson, practice
    message     TEXT,             -- why it failed
    session_id  TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL
  );
  CREATE INDEX lesson_queue_order ON lesson_queue (position);
  `,
  // 47 — the working shown with a practice answer (PW1): in math and science, the steps written in the check-in's
  // box above the answer line. Only the answer is checked; the working is kept with it, as the learner wrote it.
  `
  ALTER TABLE attempts ADD COLUMN working TEXT;
  `,
  // 48 — a flashcard made twice for a concept (WU1): a lesson on it written again added its cards again, so the same
  // question came up twice in a warm-up. One copy is kept: the one reviewed most (so no review history is lost where
  // only one copy was reviewed), else the older one.
  `
  DELETE FROM cards WHERE EXISTS (
    SELECT 1 FROM cards kept
    WHERE kept.concept_id = cards.concept_id
      AND lower(trim(kept.front)) = lower(trim(cards.front))
      AND kept.id <> cards.id
      AND (
        (SELECT COUNT(*) FROM review_log WHERE card_id = kept.id) > (SELECT COUNT(*) FROM review_log WHERE card_id = cards.id)
        OR ((SELECT COUNT(*) FROM review_log WHERE card_id = kept.id) = (SELECT COUNT(*) FROM review_log WHERE card_id = cards.id)
          AND (kept.created_at < cards.created_at OR (kept.created_at = cards.created_at AND kept.id < cards.id)))
      )
  );
  `,
  // 49 — the advisor on the home page (AD1): one conversation per learner about what to learn, and with a reply the
  // goals it proposed (in `data`), each started as a goal of its own or not.
  `
  CREATE TABLE advisor_messages (
    id         INTEGER PRIMARY KEY,
    learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('user','advisor')),
    text       TEXT NOT NULL,
    data       TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX advisor_messages_by_learner ON advisor_messages (learner_id, id);
  `,
  // 50 — a lesson's practice problems are made through the queue (PQ1): a queue item is a lesson to build, or the
  // practice of the lesson under way named in session_id.
  `
  ALTER TABLE lesson_queue ADD COLUMN kind TEXT NOT NULL DEFAULT 'lesson' CHECK (kind IN ('lesson','practice'));
  `,
  // 51 — a goal's roadmap is built through the queue (QP1): a third kind of item, "plan", which is about a goal and
  // no concept (what the learner asked to change is in `context`). The table is made again to let concept_id be
  // empty for it; every row is kept.
  `
  CREATE TABLE lesson_queue_next (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL DEFAULT 'lesson' CHECK (kind IN ('lesson','practice','plan')),
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    concept_id  TEXT REFERENCES concepts(id) ON DELETE CASCADE,   -- none for a roadmap
    context     TEXT,             -- what the learner asked the lesson to focus on, or the roadmap to change
    position    REAL NOT NULL,    -- the order items are built in
    state       TEXT NOT NULL CHECK (state IN ('waiting','building','ready','failed')),
    stage       TEXT,             -- while building: planning, lesson, practice; a roadmap's progress as JSON
    message     TEXT,             -- why it failed
    session_id  TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL,
    CHECK (kind = 'plan' OR concept_id IS NOT NULL)
  );
  INSERT INTO lesson_queue_next (id, kind, goal_id, concept_id, context, position, state, stage, message, session_id, created_at)
    SELECT id, kind, goal_id, concept_id, context, position, state, stage, message, session_id, created_at FROM lesson_queue;
  DROP TABLE lesson_queue;
  ALTER TABLE lesson_queue_next RENAME TO lesson_queue;
  CREATE INDEX lesson_queue_order ON lesson_queue (position);
  `,
  // 52 — a lesson built again (QL1): asked for from its concept's row, in place of a lesson there is on the concept
  // (ready, under way or set aside). That lesson stays until the new one is opened.
  `
  ALTER TABLE lesson_queue ADD COLUMN rebuild INTEGER NOT NULL DEFAULT 0;
  `,
  // 53 — how long each build took (QD1): when the build of an item started (it went to "building") and when it
  // ended (ready or failed). Both are empty while it waits its turn, so each attempt is timed from its own start.
  `
  ALTER TABLE lesson_queue ADD COLUMN started_at TEXT;
  ALTER TABLE lesson_queue ADD COLUMN ended_at TEXT;
  `,
  // 54 — a concept is Proficient, then Mastered (D126): since when it is proficient. Both columns are read from the
  // evidence history (mastery.ts `conceptLevel`), which the start-up recomputation fills in; `mastered_at` now means
  // Mastered by that rule, so what it held before is cleared.
  `
  ALTER TABLE mastery ADD COLUMN proficient_at TEXT;
  UPDATE mastery SET mastered_at = NULL;
  `,
  // 55 — levels past school (D127): a college or graduate student, or an adult. Chosen where a grade is, and kept
  // beside it, since the grade columns allow only kindergarten to 12; one of the two is set, or neither.
  `
  ALTER TABLE learners ADD COLUMN level TEXT CHECK (level IS NULL OR level IN ('college','graduate','adult'));
  ALTER TABLE goals ADD COLUMN level TEXT CHECK (level IS NULL OR level IN ('college','graduate','adult'));
  `,
  // 56 — a milestone's checkpoint is made through the queue (CQ1): a fourth kind of item, "checkpoint", which is
  // about a goal and no concept (`context` is the milestone's id, `assessment_id` the checkpoint it made). The table
  // is made again to widen the kind and the rule about concept_id; every row is kept.
  `
  CREATE TABLE lesson_queue_next (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL DEFAULT 'lesson' CHECK (kind IN ('lesson','practice','plan','checkpoint')),
    goal_id       TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    concept_id    TEXT REFERENCES concepts(id) ON DELETE CASCADE,   -- none for a roadmap or a checkpoint
    context       TEXT,             -- the focus of a lesson; what a roadmap is to change; a checkpoint's milestone id
    position      REAL NOT NULL,
    state         TEXT NOT NULL CHECK (state IN ('waiting','building','ready','failed')),
    stage         TEXT,             -- while building: planning, lesson, practice; a roadmap's or checkpoint's progress as JSON
    message       TEXT,
    session_id    TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL,
    rebuild       INTEGER NOT NULL DEFAULT 0,
    started_at    TEXT,
    ended_at      TEXT,
    assessment_id TEXT,             -- the checkpoint a checkpoint item made
    CHECK (kind IN ('plan','checkpoint') OR concept_id IS NOT NULL)
  );
  INSERT INTO lesson_queue_next (id, kind, goal_id, concept_id, context, position, state, stage, message, session_id, created_at, rebuild, started_at, ended_at)
    SELECT id, kind, goal_id, concept_id, context, position, state, stage, message, session_id, created_at, rebuild, started_at, ended_at FROM lesson_queue;
  DROP TABLE lesson_queue;
  ALTER TABLE lesson_queue_next RENAME TO lesson_queue;
  CREATE INDEX lesson_queue_order ON lesson_queue (position);
  `,
  // 57 — saved graphs (GC6): a graph from the Graph tab kept with a lesson, the goal's notebook or the goal (what was
  // typed, the range of x, the sliders' values), and the saved graphs put on a worksheet.
  `
  CREATE TABLE saved_graphs (
    id          INTEGER PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    place       TEXT NOT NULL CHECK (place IN ('lesson','notebook','goal')),
    session_id  TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    notebook_id INTEGER REFERENCES notebooks(id) ON DELETE SET NULL,
    title       TEXT NOT NULL,
    text        TEXT NOT NULL,
    range_min   REAL NOT NULL,
    range_max   REAL NOT NULL,
    sliders     TEXT NOT NULL DEFAULT '{}',
    created_at  TEXT NOT NULL
  );
  CREATE INDEX saved_graphs_by_goal ON saved_graphs (goal_id, id);
  CREATE TABLE worksheet_graphs (
    worksheet_id TEXT NOT NULL REFERENCES worksheets(id) ON DELETE CASCADE,
    graph_id     INTEGER NOT NULL REFERENCES saved_graphs(id) ON DELETE CASCADE,
    position     INTEGER NOT NULL,
    PRIMARY KEY (worksheet_id, graph_id)
  );
  `,
  // 58 — a worksheet's header (WH1): what it says besides its title (an instructions line, who it is from, the blanks to
  // fill in, whether the grade note shows), as JSON; and the one a goal's new worksheets start with.
  `
  ALTER TABLE worksheets ADD COLUMN header TEXT;
  ALTER TABLE goals ADD COLUMN worksheet_header TEXT;
  `,
  // 59 — what the person in charge wrote about a learner (their interests, what helps them, what to avoid): given to
  // the planner and to the writers of lessons and practice problems.
  `
  ALTER TABLE learners ADD COLUMN about TEXT;
  `,
  // 60 — a worksheet is made through the queue (WQ1): a fifth kind of item, "worksheet", about a goal and no concept
  // (`context` is what was asked for, as JSON; `worksheet_id` the worksheet it made). The table is made again to widen
  // the kind and the rule about concept_id; every row is kept.
  `
  CREATE TABLE lesson_queue_next (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL DEFAULT 'lesson' CHECK (kind IN ('lesson','practice','plan','checkpoint','worksheet')),
    goal_id       TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    concept_id    TEXT REFERENCES concepts(id) ON DELETE CASCADE,   -- none for a roadmap, a check or a worksheet
    context       TEXT,             -- a lesson's focus; what a roadmap is to change; a check's milestone; a worksheet's request (JSON)
    position      REAL NOT NULL,
    state         TEXT NOT NULL CHECK (state IN ('waiting','building','ready','failed')),
    stage         TEXT,             -- while building: planning, lesson, practice; a roadmap's, check's or worksheet's progress as JSON
    message       TEXT,
    session_id    TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL,
    rebuild       INTEGER NOT NULL DEFAULT 0,
    started_at    TEXT,
    ended_at      TEXT,
    assessment_id TEXT,             -- the check a check item made
    worksheet_id  TEXT,             -- the worksheet a worksheet item made
    CHECK (kind IN ('plan','checkpoint','worksheet') OR concept_id IS NOT NULL)
  );
  INSERT INTO lesson_queue_next (id, kind, goal_id, concept_id, context, position, state, stage, message, session_id, created_at, rebuild, started_at, ended_at, assessment_id)
    SELECT id, kind, goal_id, concept_id, context, position, state, stage, message, session_id, created_at, rebuild, started_at, ended_at, assessment_id FROM lesson_queue;
  DROP TABLE lesson_queue;
  ALTER TABLE lesson_queue_next RENAME TO lesson_queue;
  CREATE INDEX lesson_queue_order ON lesson_queue (position);
  `,
  // 61 — two rungs below high school on the academic ladder (SN4, D132): rungs are stored by position, so every saved
  // academic one moves up by two. A learner in kindergarten to grade 8 now starts below high school, so what they hold
  // there is worked out again from their graded work the next time it is read (the one exception to D30); their exams
  // are kept, and one passed counts again once its rung is reached. `earned_from`: where the ladder started when the
  // rung was reached. `syllabus_mapped_from`: the lowest rung a concept was matched from.
  `
  ALTER TABLE standing ADD COLUMN earned_from INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE concepts ADD COLUMN syllabus_mapped_from INTEGER;
  DELETE FROM standing WHERE subfield_id IN (SELECT id FROM subfields WHERE ladder = 'academic')
    AND learner_id IN (SELECT id FROM learners WHERE grade IN ('K','1','2','3','4','5','6','7','8'));
  UPDATE standing SET held_rung = held_rung + 2, examined_rung = examined_rung + 2, earned_from = 2
    WHERE subfield_id IN (SELECT id FROM subfields WHERE ladder = 'academic');
  UPDATE standing_exams SET rung = rung + 2 WHERE subfield_id IN (SELECT id FROM subfields WHERE ladder = 'academic');
  UPDATE syllabus_entries SET rung = rung + 2 WHERE subfield_id IN (SELECT id FROM subfields WHERE ladder = 'academic');
  -- In two steps, through negative numbers: a subfield's rungs are unique at every moment.
  UPDATE rungs SET rung = -1 - rung WHERE subfield_id IN (SELECT id FROM subfields WHERE ladder = 'academic');
  UPDATE rungs SET rung = 1 - rung WHERE rung < 0;
  UPDATE concepts SET syllabus_mapped_from = CASE WHEN subfield_id IN (SELECT id FROM subfields WHERE ladder = 'academic') THEN 2 ELSE 0 END
    WHERE syllabus_mapped_at IS NOT NULL;
  `,
  // 62 — the PDF a goal was given, kept as the file itself so the planner can be sent it (D133; the file is under
  // <home>/documents), what the learner chose to send, and whether they corrected the text read from it. A model call
  // that carried a PDF is marked with its pages: it says nothing of what a call without one costs.
  `
  CREATE TABLE goal_pdfs (
    goal_id    TEXT PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    pages      INTEGER NOT NULL,
    bytes      INTEGER NOT NULL,
    encrypted  INTEGER NOT NULL DEFAULT 0,
    corrected  INTEGER NOT NULL DEFAULT 0,
    send       TEXT CHECK (send IN ('pdf','text')),
    created_at TEXT NOT NULL
  );
  ALTER TABLE model_calls ADD COLUMN pdf_pages INTEGER;
  `,
  // 63 — a milestone's report card (GI6), kept as it was when the milestone was passed: one for each pass, so a pass
  // undone (the roadmap changed) keeps its card, and the next pass gets a new one. `card` is what it says, as JSON.
  `
  CREATE TABLE milestone_reports (
    id            INTEGER PRIMARY KEY,
    milestone_id  TEXT NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
    passed_at     TEXT NOT NULL,
    card          TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    UNIQUE (milestone_id, passed_at)
  );
  `,
  // 64 — the provider a goal's PDF was agreed to be sent to (PF2): more than one can be. Until now it was Claude's alone.
  `
  ALTER TABLE goal_pdfs ADD COLUMN send_to TEXT;
  UPDATE goal_pdfs SET send_to = 'anthropic' WHERE send = 'pdf';
  `,
  // 65 — a saved page as it looked (OV2, D135): one HTML document with its styles, pictures and fonts in it and no
  // script. It belongs to the saved copy, and goes with it.
  `
  CREATE TABLE snapshot_originals (
    source_id  INTEGER PRIMARY KEY REFERENCES snapshots(source_id) ON DELETE CASCADE,
    html       TEXT NOT NULL
  );
  `,
  // 66 — how a lesson or a roadmap was made (PX1, D137): one record per build, its steps in order (each model call's
  // instructions, request and reply, model, tokens; each check by code and what it found), as JSON. A lesson's
  // versions are counted on its concept, a roadmap's on its goal; the last five are kept. Long text is stored once, by
  // its hash, in `prompt_texts`; `build_record_texts` says which records use which, so text no record uses can go.
  // `how`: "fresh" (later, "same" and "edited"); `from_record_id`: the version it was built from.
  `
  CREATE TABLE build_records (
    id              INTEGER PRIMARY KEY,
    learner_id      TEXT REFERENCES learners(id) ON DELETE CASCADE,
    goal_id         TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL CHECK (kind IN ('lesson','plan')),
    subject         TEXT NOT NULL,
    session_id      TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    plan_id         INTEGER REFERENCES plans(id) ON DELETE CASCADE,
    version         INTEGER NOT NULL,
    how             TEXT NOT NULL DEFAULT 'fresh',
    from_record_id  INTEGER REFERENCES build_records(id) ON DELETE SET NULL,
    model           TEXT,
    steps           TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    UNIQUE (kind, subject, version)
  );
  CREATE INDEX build_records_session ON build_records (session_id);
  CREATE INDEX build_records_plan ON build_records (plan_id);
  CREATE TABLE prompt_texts (
    hash  TEXT PRIMARY KEY,
    text  TEXT NOT NULL,
    size  INTEGER NOT NULL
  );
  CREATE TABLE build_record_texts (
    record_id  INTEGER NOT NULL REFERENCES build_records(id) ON DELETE CASCADE,
    hash       TEXT NOT NULL,
    PRIMARY KEY (record_id, hash)
  );
  CREATE INDEX build_record_texts_hash ON build_record_texts (hash);
  `,
  // 67 — how everything else a model makes was made (PX2, D137): a batch of practice problems, a worksheet, a
  // checkpoint or starting-point check, a raised target's additions, a space's recommended goals, suggested resources,
  // a Standing syllabus and a connection question. Each record names what it is about, and goes with it. A syllabus
  // belongs to no goal (every learner shares it), so `goal_id` may be empty. The table is rebuilt for its new kinds;
  // its texts' links are kept aside meanwhile, so dropping it doesn't take them, and the new table's reference to
  // itself names the new table until it is renamed, so dropping the old one doesn't clear `from_record_id`.
  // `items.record_id` and `library_sources.record_id`: the batch of practice problems, or the suggestions, it was
  // made in (no reference: such a record goes only with its concept or its goal, and they with it).
  `
  CREATE TABLE build_record_texts_kept AS SELECT record_id, hash FROM build_record_texts;
  DROP TABLE build_record_texts;
  CREATE TABLE build_records_next (
    id              INTEGER PRIMARY KEY,
    learner_id      TEXT REFERENCES learners(id) ON DELETE CASCADE,
    goal_id         TEXT REFERENCES goals(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL CHECK (kind IN ('lesson','plan','practice','worksheet','checkpoint','extension','space_goals','suggestions','syllabus','connection')),
    subject         TEXT NOT NULL,
    session_id      TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    plan_id         INTEGER REFERENCES plans(id) ON DELETE CASCADE,
    concept_id      TEXT REFERENCES concepts(id) ON DELETE CASCADE,
    worksheet_id    TEXT REFERENCES worksheets(id) ON DELETE CASCADE,
    assessment_id   TEXT REFERENCES assessments(id) ON DELETE CASCADE,
    extension_id    INTEGER REFERENCES plan_extensions(id) ON DELETE CASCADE,
    subfield_id     TEXT REFERENCES subfields(id) ON DELETE CASCADE,
    connection_id   INTEGER REFERENCES connections(id) ON DELETE CASCADE,
    version         INTEGER NOT NULL,
    how             TEXT NOT NULL DEFAULT 'fresh',
    from_record_id  INTEGER REFERENCES build_records_next(id) ON DELETE SET NULL,
    model           TEXT,
    steps           TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    UNIQUE (kind, subject, version)
  );
  INSERT INTO build_records_next (id, learner_id, goal_id, kind, subject, session_id, plan_id, version, how, from_record_id, model, steps, created_at)
    SELECT id, learner_id, goal_id, kind, subject, session_id, plan_id, version, how, from_record_id, model, steps, created_at FROM build_records;
  DROP TABLE build_records;
  ALTER TABLE build_records_next RENAME TO build_records;
  CREATE INDEX build_records_session ON build_records (session_id);
  CREATE INDEX build_records_plan ON build_records (plan_id);
  CREATE INDEX build_records_concept ON build_records (concept_id);
  CREATE INDEX build_records_worksheet ON build_records (worksheet_id);
  CREATE INDEX build_records_assessment ON build_records (assessment_id);
  CREATE INDEX build_records_extension ON build_records (extension_id);
  CREATE INDEX build_records_subfield ON build_records (subfield_id);
  CREATE INDEX build_records_connection ON build_records (connection_id);
  CREATE TABLE build_record_texts (
    record_id  INTEGER NOT NULL REFERENCES build_records(id) ON DELETE CASCADE,
    hash       TEXT NOT NULL,
    PRIMARY KEY (record_id, hash)
  );
  CREATE INDEX build_record_texts_hash ON build_record_texts (hash);
  INSERT INTO build_record_texts (record_id, hash) SELECT record_id, hash FROM build_record_texts_kept;
  DROP TABLE build_record_texts_kept;
  ALTER TABLE items ADD COLUMN record_id INTEGER;
  ALTER TABLE library_sources ADD COLUMN record_id INTEGER;
  `,
  // 68 — the prompt chosen for a lesson or a roadmap built again (PX3, D137): "same as last time" or an edit, as JSON
  // (how, the version it was taken from, the instructions and the request), kept with the queue item so that it is
  // built with it after the app is started again. Null: built fresh.
  `
  ALTER TABLE lesson_queue ADD COLUMN prompt TEXT;
  `,
  // 69 — what a worksheet was asked for (PX4): its concepts, how many problems, its title and how they are worded, as
  // JSON, so that **Make it again** asks for the same. Null for one made before: what it has stands for it. And the
  // worksheet a queue item makes again (**Make it again**), so that a failed edit can be edited again from it.
  `
  ALTER TABLE worksheets ADD COLUMN request TEXT;
  ALTER TABLE lesson_queue ADD COLUMN again_of TEXT;
  `,
  // 70 — changes to a reader's copy (RT2, D138): each change's operations, in order, as JSON, with the copy's blocks
  // before it, so that Undo puts back the last. `lines`: what it did, in plain words. They belong to the copy: a new
  // copy saved in its place starts without them.
  `
  CREATE TABLE snapshot_changes (
    id         INTEGER PRIMARY KEY,
    source_id  INTEGER NOT NULL REFERENCES snapshots(source_id) ON DELETE CASCADE,
    ops        TEXT NOT NULL,
    before     TEXT NOT NULL,
    lines      TEXT NOT NULL,
    made_at    TEXT NOT NULL
  );
  CREATE INDEX snapshot_changes_by_source ON snapshot_changes (source_id, id);
  `,
  // 71 — the changes made to a copy before a new copy took its place (RT4, D138): kept as a record, as they were in
  // snapshot_changes, so the new copy can be offered the ones that still fit. Only the last copy's that had changes.
  `
  CREATE TABLE snapshot_past_changes (
    id         INTEGER PRIMARY KEY,
    source_id  INTEGER NOT NULL REFERENCES snapshots(source_id) ON DELETE CASCADE,
    ops        TEXT NOT NULL,
    before     TEXT NOT NULL,
    lines      TEXT NOT NULL,
    made_at    TEXT NOT NULL
  );
  CREATE INDEX snapshot_past_changes_by_source ON snapshot_past_changes (source_id, id);
  `,
  // 72 — answers changed in an open check (CQ2): a checkpoint or starting-point check's answer can be changed until
  // it is finished. The answer is replaced in its attempt (only the latest counts, once, at finish), and the one it
  // replaced is kept here as a record, as a second opinion keeps the grade it replaced.
  `
  CREATE TABLE replaced_answers (
    id           INTEGER PRIMARY KEY,
    attempt_id   INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    response     TEXT,
    working      TEXT,
    score        REAL NOT NULL,
    correct      INTEGER NOT NULL,
    feedback     TEXT,
    model        TEXT,
    ts           TEXT NOT NULL,
    replaced_at  TEXT NOT NULL
  );
  CREATE INDEX replaced_answers_by_attempt ON replaced_answers (attempt_id, id);
  `,
  // 73 — the Sketchbook (SK10, D139): the sketches the tutors drew, kept apart from the conversations, so starting a
  // conversation over keeps them. `message_id` and `message_at` name the reply it was drawn in (not a key: the
  // sketch outlives it; the time tells a reply from a later one given the same id); `n` which of its sketches.
  // `name` is the sketch's title, or its words. A goal's replies from before are copied in on its first read
  // (`goals.sketches_kept`).
  `
  CREATE TABLE sketches (
    id           INTEGER PRIMARY KEY,
    goal_id      TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('space','goal','lesson')),
    message_id   INTEGER NOT NULL,
    message_at   TEXT NOT NULL,
    n            INTEGER NOT NULL,
    session_id   TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    lesson_title TEXT,
    name         TEXT NOT NULL,
    block        TEXT NOT NULL,
    UNIQUE (kind, message_id, message_at, n)
  );
  CREATE INDEX sketches_by_goal ON sketches (goal_id, message_at);
  ALTER TABLE goals ADD COLUMN sketches_kept INTEGER NOT NULL DEFAULT 0;
  `,
  // 74 — the versions of a lesson (LC1, D141): the tutor changes a lesson's text when asked, and each version is kept.
  // `n` counts from 1, the lesson as built, written when the first change is made. `lesson` is the lesson's text
  // without its check questions (they never change). `kind`: built, change (the tutor's), restore (an earlier version
  // brought back, `from_n`), report (corrected after a report, L2). `message_id` names the tutor's reply that made a
  // change (not a key: Start over clears the conversation, and the versions stay).
  `
  CREATE TABLE lesson_versions (
    id          INTEGER PRIMARY KEY,
    session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    n           INTEGER NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('built','change','restore','report')),
    lesson      TEXT NOT NULL,
    asked       TEXT,
    summary     TEXT NOT NULL,
    from_n      INTEGER,
    message_id  INTEGER,
    model       TEXT,
    made_at     TEXT NOT NULL,
    UNIQUE (session_id, n)
  );
  `,
  // 75 — a copy's versions (RT6, D144): each change to a reader's copy is a version, with what the learner asked for
  // (`asked`, null for one made another way) and a line that sums it up. `restores`: a change that put back an earlier
  // version (0: the copy as first read; else the change whose version it is), with no operations of its own; it is a
  // version too, so a restore can be undone.
  `
  ALTER TABLE snapshot_changes ADD COLUMN asked TEXT;
  ALTER TABLE snapshot_changes ADD COLUMN summary TEXT;
  ALTER TABLE snapshot_changes ADD COLUMN restores INTEGER;
  `,
  // 76 — a tutor's turns as jobs of the gateway (JB1, D145): a question to the research or the lesson tutor, and a
  // change it makes, run to the end whether or not the page that asked is still there; only Stop ends one early.
  // `conversation`: 'space:<goal id>' or 'lesson:<session id>'; one turn runs at a time in each, the next waits.
  // `kind`: a question ('reply') or a change a reply offered ('change', `message_id` its reply); `source_id`: the copy a
  // passage asked about is from. `changing`: the change is being made. Ids are never used again (AUTOINCREMENT): a turn's
  // calls are found by its id, and ended turns are deleted. A turn the gateway was closed during is marked failed when it starts again. `model_calls.turn_id`:
  // the turn a call was made for, so what a failed turn spent can be said.
  `
  CREATE TABLE tutor_turns (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation  TEXT NOT NULL,
    goal_id       TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL CHECK (kind IN ('reply','change')),
    asked         TEXT NOT NULL,
    quote         TEXT,
    source_id     INTEGER,
    message_id    INTEGER,
    state         TEXT NOT NULL CHECK (state IN ('queued','running','done','failed','stopped')),
    changing      INTEGER NOT NULL DEFAULT 0,
    error         TEXT,
    started_at    TEXT NOT NULL,
    ended_at      TEXT
  );
  CREATE INDEX tutor_turns_by_conversation ON tutor_turns (conversation, id);
  ALTER TABLE model_calls ADD COLUMN turn_id INTEGER;
  `,
  // 77 — how a change to a reader's copy was asked (RT8, D146): 'asked', in the learner's own words, or 'clean_up', a
  // clean-up asked in general, which keeps RT2's strict checks. A new copy offered the old copy's changes checks each
  // again as it was asked. Null for a change made before: worked out from what was asked.
  `
  ALTER TABLE snapshot_changes ADD COLUMN mode TEXT CHECK (mode IN ('asked','clean_up'));
  ALTER TABLE snapshot_past_changes ADD COLUMN asked TEXT;
  ALTER TABLE snapshot_past_changes ADD COLUMN mode TEXT CHECK (mode IN ('asked','clean_up'));
  `,
  // 78 — what a saved page's copy left out (PI1): `{ hidden, pictures }`, JSON arrays of plain text (the passages the page
  // hid from its reader, the descriptions of pictures that couldn't be saved), for the learner to read; never given to a
  // tutor. Null when nothing was left out (and for copies saved before).
  `
  ALTER TABLE snapshots ADD COLUMN left_out TEXT;
  `,
  // 79 — the fields a model sorted a goal into, when code couldn't tell from its words (PO4): kept with a hash of the
  // words it was asked about, so a goal whose words changed is asked again. Its fields are a JSON array of field names.
  `
  CREATE TABLE goal_fields (
    goal_id  TEXT PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE,
    subject  TEXT NOT NULL,
    fields   TEXT NOT NULL
  );
  `,
  // 80 — figures in the Sketchbook (FE4, D163): how a kept picture is written, a `sketch` block's lines or a `figure`
  // block's JSON spec, which FigureFactory draws. Every picture kept before is a sketch.
  `
  ALTER TABLE sketches ADD COLUMN format TEXT NOT NULL DEFAULT 'sketch' CHECK (format IN ('sketch','figure'));
  `,
  // 81 — the score is cumulative and Mastered needs it at 80% (D164): the report card of each milestone still passed
  // is made again from its evidence, with the new rules, the next time it is asked for. A card from a pass a roadmap
  // change undid can't be made again (its milestone no longer has that pass) and is kept as it was.
  `
  DELETE FROM milestone_reports
   WHERE EXISTS (SELECT 1 FROM milestones m WHERE m.id = milestone_reports.milestone_id AND m.passed_at = milestone_reports.passed_at);
  `,
  // 82 — a course's resources from its CSV (SC2a, D168): each link or file name of a lesson's row, waiting to be
  // downloaded (or added) once the roadmap is approved; kept, it is a library source attached to the lesson.
  `
  CREATE TABLE course_resources (
    id          INTEGER PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    concept_id  TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    position    INTEGER NOT NULL,
    address     TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','kept','failed')),
    source_id   INTEGER REFERENCES library_sources(id) ON DELETE SET NULL,
    problem     TEXT
  );
  CREATE INDEX course_resources_goal ON course_resources (goal_id, position);
  `,
  // 83 — a course's PDFs kept as documents (SC2b, D168; D97 had one document a goal): each PDF resource kept from a
  // CSV is a document of its library source, with its text page by page, its figures, and the file (under
  // <home>/documents/course/<goal>). A figure is of the goal's own document (document_id NULL) or of one of these.
  // A row's pages, as the CSV gave them, say which of its document's pages the lesson reads.
  `
  CREATE TABLE course_documents (
    id          INTEGER PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    source_id   INTEGER NOT NULL UNIQUE REFERENCES library_sources(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    file        TEXT,
    bytes       INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
  );
  CREATE TABLE course_document_pages (
    document_id INTEGER NOT NULL REFERENCES course_documents(id) ON DELETE CASCADE,
    page        INTEGER NOT NULL,
    text        TEXT NOT NULL,
    PRIMARY KEY (document_id, page)
  );
  ALTER TABLE figures ADD COLUMN document_id INTEGER REFERENCES course_documents(id) ON DELETE CASCADE;
  CREATE INDEX figures_by_document ON figures (document_id, page);
  ALTER TABLE course_resources ADD COLUMN pages TEXT;
  `,
  // 84 — the files chosen with a course's CSV at Create (SC2c): each named by a row, by its name (lower case, without a
  // folder). A PDF is kept under <home>/documents/course/<goal> until its row is downloaded; any other file as its text.
  `
  CREATE TABLE course_files (
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    title       TEXT NOT NULL,
    file        TEXT,
    text        TEXT,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (goal_id, name)
  );
  `,
  // 85 — how a concept's lesson is taught (GU2, D169): 'guided' (its readings are the lesson, GU1b) or 'written' (a lesson
  // written for the learner). Null: the default, guided for a CSV course's lesson with a reading kept, written otherwise.
  `
  ALTER TABLE concepts ADD COLUMN lesson_mode TEXT CHECK (lesson_mode IN ('guided', 'written'));
  `,
  // 86 — a scan's pages as pictures (GU3c): drawn in the browser as the scan is kept, the file of each page's JPEG
  // (under the goal's course documents), for a lesson guided by the scan to be written from them.
  `
  ALTER TABLE course_document_pages ADD COLUMN picture TEXT;
  `,
  // 87 — homework (HW1a, D170): an assignment of a goal (the learner's), for a lesson's concept or none, with its
  // material's text and its questions as split out (and corrected), each with the learner's working.
  `
  CREATE TABLE assignments (
    id          INTEGER PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    concept_id  TEXT REFERENCES concepts(id) ON DELETE SET NULL,
    title       TEXT NOT NULL,
    due         TEXT,
    graded      INTEGER NOT NULL DEFAULT 1,
    intro       TEXT NOT NULL DEFAULT '',
    material    TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );
  CREATE INDEX assignments_by_goal ON assignments (goal_id, due);
  CREATE TABLE assignment_questions (
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    position      INTEGER NOT NULL,
    label         TEXT NOT NULL,
    prompt        TEXT NOT NULL,
    working       TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (assignment_id, position)
  );
  `,
  // 88 — an assignment's pages as pictures (HW1b): photos or a scan's pages, JPEGs, in order, read into its text.
  `
  CREATE TABLE assignment_files (
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    position      INTEGER NOT NULL,
    data          BLOB NOT NULL,
    PRIMARY KEY (assignment_id, position)
  );
  `,
  // 89 — the homework tutor's conversations (HW2): each question of an assignment has its own, by the question's key.
  `
  CREATE TABLE assignment_messages (
    id            INTEGER PRIMARY KEY,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    question_key  TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('user','assistant')),
    text          TEXT NOT NULL,
    created_at    TEXT NOT NULL
  );
  CREATE INDEX assignment_messages_by_question ON assignment_messages (assignment_id, question_key, id);
  `,
  // 90 — an assignment the app makes (HW3): its questions are practice items, held (graded, none shown) until it is
  // handed in.
  `
  ALTER TABLE assignments ADD COLUMN made INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE assignments ADD COLUMN handed_in_at TEXT;
  ALTER TABLE assignment_questions ADD COLUMN item_id TEXT REFERENCES items(id) ON DELETE SET NULL;
  CREATE INDEX assignment_questions_by_item ON assignment_questions (item_id);
  `,
  // 91 — a course's due dates and other rows (SC3, §7's ExternalEvent): dated homework and exams, a checkpoint's wider
  // coverage (an exam row's: every lesson since the last one), and the assignments made from the course's own rows.
  `
  CREATE TABLE external_events (
    id         INTEGER PRIMARY KEY,
    goal_id    TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('exam','due')),
    graded     INTEGER NOT NULL DEFAULT 1,
    title      TEXT NOT NULL,
    at         TEXT NOT NULL,
    scope_concept_ids TEXT NOT NULL
  );
  CREATE INDEX external_events_by_goal ON external_events (goal_id, at);
  ALTER TABLE milestones ADD COLUMN covers TEXT;
  ALTER TABLE assignments ADD COLUMN from_course INTEGER NOT NULL DEFAULT 0;
  `,
  // 92 — one learner-set reading position per saved source (BM1, D173).
  `
  CREATE TABLE source_bookmarks (
    source_id INTEGER PRIMARY KEY REFERENCES library_sources(id) ON DELETE CASCADE,
    block INTEGER,
    fraction REAL NOT NULL,
    words TEXT NOT NULL,
    preceding TEXT NOT NULL,
    following TEXT NOT NULL,
    page INTEGER,
    saved_at TEXT NOT NULL
  );
  `,
  // 93 — a lesson under way written the other way through the queue (FX6): a sixth kind of item, "rewrite", about the
  // lesson in `session_id` (`context` is the way: guided or written). The table is made again to widen the kind; every row is kept.
  `
  CREATE TABLE lesson_queue_next (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL DEFAULT 'lesson' CHECK (kind IN ('lesson','practice','plan','checkpoint','worksheet','rewrite')),
    goal_id       TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    concept_id    TEXT REFERENCES concepts(id) ON DELETE CASCADE,
    context       TEXT,
    position      REAL NOT NULL,
    state         TEXT NOT NULL CHECK (state IN ('waiting','building','ready','failed')),
    stage         TEXT,
    message       TEXT,
    session_id    TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL,
    rebuild       INTEGER NOT NULL DEFAULT 0,
    started_at    TEXT,
    ended_at      TEXT,
    assessment_id TEXT,
    worksheet_id  TEXT,
    prompt        TEXT,
    again_of      TEXT,
    CHECK (kind IN ('plan','checkpoint','worksheet') OR concept_id IS NOT NULL)
  );
  INSERT INTO lesson_queue_next (id, kind, goal_id, concept_id, context, position, state, stage, message, session_id, created_at, rebuild, started_at, ended_at, assessment_id, worksheet_id, prompt, again_of)
    SELECT id, kind, goal_id, concept_id, context, position, state, stage, message, session_id, created_at, rebuild, started_at, ended_at, assessment_id, worksheet_id, prompt, again_of FROM lesson_queue;
  DROP TABLE lesson_queue;
  ALTER TABLE lesson_queue_next RENAME TO lesson_queue;
  CREATE INDEX lesson_queue_order ON lesson_queue (position);
  `,
  // 94 — how long a concept's lessons are, when the learner chose (LL1); null: by its study hours.
  `
  ALTER TABLE concepts ADD COLUMN lesson_length TEXT CHECK (lesson_length IN ('short', 'standard', 'long'));
  `,
  // A learner's explicit overrides for which reviewed plugins a goal uses.
  `
  CREATE TABLE goal_plugins (
    goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
    PRIMARY KEY (goal_id, plugin_id)
  );
  `,
  // Plugins turned off for everything, and the picture and words kept of each figure a plugin has drawn, by the hash of
  // the figure's own text: what is shown when the plugin is off, gone or can't draw it.
  `
  CREATE TABLE plugins_off (plugin_id TEXT PRIMARY KEY);
  CREATE TABLE plugin_stills (
    id          TEXT PRIMARY KEY,
    plugin_id   TEXT NOT NULL,
    plugin_name TEXT NOT NULL,
    plugin_version TEXT NOT NULL,
    svg         TEXT NOT NULL,
    words       TEXT NOT NULL,
    made_at     TEXT NOT NULL
  );
  `,
  // How a learner left a plugin's figure (a game of chess half played): what its frame keeps, in the plugin's own form, and
  // in words for the tutor. By the figure's own text, as its picture is.
  `
  CREATE TABLE plugin_figures (
    learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
    id         TEXT NOT NULL,
    plugin_id  TEXT NOT NULL,
    title      TEXT NOT NULL,
    state      TEXT NOT NULL,
    words      TEXT NOT NULL,
    used_at    TEXT NOT NULL,
    PRIMARY KEY (learner_id, id)
  );
  `,
  // What a plugin's figures keep for good (each game of chess played), a record at a time, in the plugin's own form.
  `
  CREATE TABLE plugin_records (
    learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
    plugin_id  TEXT NOT NULL,
    id         TEXT NOT NULL,
    data       TEXT NOT NULL,
    kept_at    TEXT NOT NULL,
    PRIMARY KEY (learner_id, plugin_id, id)
  );
  `,
  // A conversation with a goal's tutor put away: its messages have the moment it was archived, and the one going on has none.
  `
  ALTER TABLE goal_messages ADD COLUMN archived_at TEXT;
  `,
  // Where a research space's material is in its list, once the learner has put them in order; none for one added since.
  `
  ALTER TABLE library_sources ADD COLUMN position INTEGER;
  `,
  // The PDF an assignment was read from (HW5): the file itself, shown as its pages beside its questions.
  `
  CREATE TABLE assignment_pdfs (
    assignment_id INTEGER PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE,
    data          BLOB NOT NULL
  );
  `,
  // How the learner's answer to an uploaded assignment's question was graded (HW6): the last one submitted, as JSON.
  `
  ALTER TABLE assignment_questions ADD COLUMN grade TEXT;
  `,
  // American English is the one language the app teaches in for now, by its full code: "en" left the spelling to the model.
  `
  UPDATE learners SET language = 'en-US';
  UPDATE goals SET language = 'en-US';
  `,
  // A conversation with the advisor put away, as one with a goal's tutor is.
  `
  ALTER TABLE advisor_messages ADD COLUMN archived_at TEXT;
  `,
  // A conversation in a research space put away, as one with a goal's tutor is.
  `
  ALTER TABLE space_messages ADD COLUMN archived_at TEXT;
  `,
  // Whether a pasted copy was read as Markdown (MD1): one from before has its marks in its words.
  `
  ALTER TABLE snapshots ADD COLUMN markdown INTEGER NOT NULL DEFAULT 0;
  `,
  // Whether the research tutor is sent a long document whole with each question, as the learner chose (RT9); its parts otherwise.
  `
  ALTER TABLE library_sources ADD COLUMN tutor_reads_whole INTEGER NOT NULL DEFAULT 0;
  `,
  // Navigation only. Existing goals start unfiled and deleting a folder preserves its goals.
  `
  CREATE TABLE goal_folders (
    id TEXT PRIMARY KEY,
    learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    UNIQUE (learner_id, name_key)
  );
  ALTER TABLE goals ADD COLUMN folder_id TEXT REFERENCES goal_folders(id) ON DELETE SET NULL;
  CREATE INDEX goals_folder ON goals(folder_id);
  CREATE TRIGGER unfile_moved_goal AFTER UPDATE OF parent_goal_id, space, learner_id ON goals
    WHEN NEW.folder_id IS NOT NULL AND (NEW.parent_goal_id IS NOT NULL OR NEW.space OR NEW.learner_id IS NOT OLD.learner_id)
    BEGIN UPDATE goals SET folder_id = NULL WHERE id = NEW.id; END;
  `,
  // Research spaces keep folders of their own: goals and spaces can't share one, and deleting a folder keeps its spaces.
  `
  CREATE TABLE research_folders (
    id TEXT PRIMARY KEY,
    learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    UNIQUE (learner_id, name_key)
  );
  ALTER TABLE goals ADD COLUMN research_folder_id TEXT REFERENCES research_folders(id) ON DELETE SET NULL;
  CREATE INDEX goals_research_folder ON goals(research_folder_id);
  CREATE TRIGGER unfile_moved_space AFTER UPDATE OF parent_goal_id, space, learner_id ON goals
    WHEN NEW.research_folder_id IS NOT NULL AND (NEW.parent_goal_id IS NOT NULL OR COALESCE(NEW.space, 0) <> 1 OR NEW.learner_id IS NOT OLD.learner_id)
    BEGIN UPDATE goals SET research_folder_id = NULL WHERE id = NEW.id; END;
  `,
  // A research material may sit under one parent material in the same space, one level deep.
  `
  ALTER TABLE library_sources ADD COLUMN parent_source_id INTEGER REFERENCES library_sources(id) ON DELETE SET NULL;
  CREATE INDEX library_source_parent ON library_sources(parent_source_id);
  CREATE TRIGGER material_parent_insert BEFORE INSERT ON library_sources
    WHEN NEW.parent_source_id IS NOT NULL AND (
      NEW.parent_source_id = NEW.id OR
      NOT EXISTS (SELECT 1 FROM library_sources p WHERE p.id = NEW.parent_source_id AND p.goal_id = NEW.goal_id) OR
      EXISTS (SELECT 1 FROM library_sources p WHERE p.id = NEW.parent_source_id AND p.parent_source_id IS NOT NULL)
    )
    BEGIN SELECT RAISE(ABORT, 'a material may have a parent in the same space, one level deep'); END;
  CREATE TRIGGER material_parent_update BEFORE UPDATE OF parent_source_id, goal_id ON library_sources
    WHEN NEW.parent_source_id IS NOT NULL AND (
      NEW.parent_source_id = NEW.id OR
      NOT EXISTS (SELECT 1 FROM library_sources p WHERE p.id = NEW.parent_source_id AND p.goal_id = NEW.goal_id) OR
      EXISTS (SELECT 1 FROM library_sources p WHERE p.id = NEW.parent_source_id AND p.parent_source_id IS NOT NULL) OR
      EXISTS (SELECT 1 FROM library_sources c WHERE c.parent_source_id = NEW.id)
    )
    BEGIN SELECT RAISE(ABORT, 'a material may have a parent in the same space, one level deep'); END;
  `,
  // A research material the tutor wrote, so the reader can say where it came from.
  `
  ALTER TABLE snapshots ADD COLUMN tutor INTEGER NOT NULL DEFAULT 0;
  `,
  // A course homework's event and its assignment are one calendar entry (CAL1, D211): linked from before, or by the same title.
  `
  ALTER TABLE external_events ADD COLUMN assignment_id INTEGER REFERENCES assignments(id) ON DELETE CASCADE;
  WITH ev AS (
    SELECT id, goal_id, title, json_extract(scope_concept_ids, '$[0]') AS concept_id,
           ROW_NUMBER() OVER (PARTITION BY goal_id, title, json_extract(scope_concept_ids, '$[0]') ORDER BY id DESC) AS rn
      FROM external_events WHERE kind = 'due'
  ), ass AS (
    SELECT id, goal_id, title, concept_id,
           ROW_NUMBER() OVER (PARTITION BY goal_id, title, concept_id ORDER BY id DESC) AS rn
      FROM assignments WHERE from_course = 1 AND (due IS NOT NULL OR updated_at > created_at)
  )
  UPDATE external_events SET assignment_id = (
    SELECT ass.id FROM ev JOIN ass ON ass.goal_id = ev.goal_id AND ass.title = ev.title AND ass.concept_id IS ev.concept_id AND ass.rn = ev.rn
     WHERE ev.id = external_events.id
  ) WHERE kind = 'due' AND assignment_id IS NULL;
  CREATE INDEX external_events_by_assignment ON external_events (assignment_id);
  `,
  // A class's day of the learner's choosing (CAL3, D211): the scheduler lays it out there first; only this day is kept.
  `
  CREATE TABLE chosen_class_days (
    concept_id TEXT PRIMARY KEY REFERENCES concepts(id) ON DELETE CASCADE,
    date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    start      TEXT,
    minutes    INTEGER CHECK (minutes IS NULL OR minutes BETWEEN 5 AND 720),
    updated_at TEXT NOT NULL
  );
  CREATE INDEX chosen_class_days_date ON chosen_class_days (date);
  `,
  // Undoing a lesson's fit to its time or goals (CAL4): the old goals, hours and length, and a class added with them.
  `
  CREATE TABLE calendar_class_undos (
    concept_id               TEXT PRIMARY KEY REFERENCES concepts(id) ON DELETE CASCADE,
    goal_id                  TEXT NOT NULL,
    previous_mastery_criteria TEXT NOT NULL,
    previous_est_hours       REAL,
    previous_lesson_length   TEXT,
    added_concept_id         TEXT REFERENCES concepts(id) ON DELETE SET NULL,
    created_at               TEXT NOT NULL
  );
  `,
  // A lesson row's date in a course file is the day its class meets, not a due date (CAL6, D213): old course lesson
  // due events go, while the date stays in the approved plan's course.due. Homework keeps its own due event.
  `
  DELETE FROM external_events
   WHERE kind = 'due' AND assignment_id IS NULL
     AND EXISTS (
       SELECT 1
         FROM plans p,
              json_each(json_extract(p.body, '$.course.due')) jd,
              json_each(json_extract(p.body, '$.draft.concepts')) jc
        WHERE p.goal_id = external_events.goal_id
          AND p.status = 'approved'
          AND json_extract(p.body, '$.madeFrom') = 'csv'
          AND json_extract(jc.value, '$.key') = jd.key
          AND json_extract(jc.value, '$.title') = external_events.title
     );
  `,
  // Lessons built ahead by the planner (BA1): queue items it adds don't count toward the learner's five and are
  // built after what the learner asked for; attempts and whether a stale lesson was already remade once.
  `
  ALTER TABLE lesson_queue ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lesson_queue ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lesson_queue ADD COLUMN ahead_rebuilt INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lesson_queue ADD COLUMN explicit INTEGER NOT NULL DEFAULT 0;
  `,
];
