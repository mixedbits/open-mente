# Audit: prompt quality & token efficiency

- **Audit date:** 2026-12-27
- **Audit type:** prompt-token-audit
- **Auditor model:** openrouter/deepseek/deepseek-v4.1-flash-1214:tee (DeepSeek V4.1 Flash 1214, TEE)
- **Repository commit:** e7d5e2f4

I reviewed the prompt builders, model-call wrappers, pack generation, grading, tutor context assembly, prompt templates, and the local usage ledger (aggregate rows only; no learner content). No code changed.

**Not inspected:** desktop shell, signing, updates, plugin sandboxing, network egress, browser rendering, database migrations, or live model quality. The ledger was read only through aggregate queries; no learner answers, prompts, or model outputs were inspected, and no live model calls were run for this audit.

## What the ledger says

All-time: **1,738 calls, 15.2M tokens, $75.58**. Last 7 days: **7.62M tokens, $17.59**.

| Area | Calls | Avg input + cache-write | Avg output | Total tokens | Cost |
|---|---:|---:|---:|---:|---:|
| Tutor (all, last 7d) | 201 | 11.3k | 1.3k | 5.82M | $9.51 |
| — research-space tutor | 57 | 22.2k (+ 53.3k cache read) | 0.5k | **4.34M** | **$5.35** |
| Lessons (last 7d) | 63 | 5.0k | 7.3k | 0.79M | $3.26 |
| Plans (last 7d) | 16 | 2.3k | 7.8k | 0.16M | $1.52 |

**Research-space tutoring is now the single largest token consumer**: 57 calls, 51 of them above 50k prompt tokens, with 42 at roughly 83k. Output is tiny — the cost is almost entirely carrying context.

## What is already strong

- **Code owns state and verification.** Mastery, scheduling, item proofs and answer keys do not depend on prompt compliance.
- **Good role separation.** Graders do not see the tutor's brief, notes, or learner profile.
- **Explicit output contracts.** JSON schemas, lenient parsing, repair attempts and validators are widespread.
- **Targeted subject rules already exist.** The LQ5 work removed rules a lesson cannot use, and objectives are tied to checks (LQ1).
- **Strong observability.** The usage ledger, per-action estimates, prompt records and template overrides make optimization measurable.
- **Caching is working where prompts are stable.** In the research tutor, rapid follow-ups re-read the cache instead of rewriting the whole prefix.

The main weakness is architectural: **prompt logic has accumulated feature by feature.** New capabilities append long sections to always-sent system prompts, so prompts now contain overlapping teaching advice, optional-mode instructions, and repeated context. That hurts both token cost and instruction salience.

---

## Findings, highest impact first

### 1. Research-space tutor sends whole documents far too readily — highest token impact

**Evidence**
- `WINDOW_SHARE = 0.5` in `packages/gateway/src/space/copy.ts`: a copy may consume half of a 200k-token window before falling back to "parts".
- Last 7 days: 57 research-space tutor calls averaged **75.5k prompt tokens**; 51 exceeded 50k; 42 were ~83k.
- Those 57 calls account for **57% of all tokens** in the period but only 30k output tokens.
- Cache behavior is gap-sensitive: 30 follow-ups under a minute hit cache (~76k read, tiny write); 12 calls more than five minutes apart paid **52k–71k cache writes with zero cache read**.

**Why it matters**
Whole-document prompts are expensive after any natural pause, dilute instructions, and make answers more likely to drift or over-explain. The learner's typical question only needs a handful of sections.

**Recommendation**
- Change the default for copies above roughly **10k–15k tokens** to `reads: "parts"`: section map + section being read + sections named by the question + word-matched passages.
- Lower `WINDOW_SHARE` for interactive tutoring (for example 0.10–0.15). Keep whole-copy reading as an explicit "Read whole document" option or for whole-document tasks.
- Keep the existing stable-prefix caching, but cache the smaller map/passages prefix.
- Validate on synthesis questions ("summarise the paper", "how do sections 2 and 5 disagree") so retrieval-first does not reduce answer quality.

**Expected effect:** 60–80% fewer prompt tokens on typical research-tutor questions, with little or no loss on focused questions.

---

### 2. Lesson prompts are large and repeat the same pedagogy several times

**Measured rendered sizes** (`lessonSystem` + `lessonRequest`, approximate tokens at 4 chars/token):

| Lesson | System | Request | Total before sources/notes |
|---|---:|---:|---:|
| History, "Estates-General" | 2.4k | 1.0k | 3.4k |
| Linear algebra, eigenvalues | 3.7k | 1.1k | 4.8k |
| Spanish general / no grade | 4.8k | 0.8k | 5.6k |
| Science, grade 10 mechanics | **6.1k** | **2.0k** | **8.1k** |

Components:
- `LESSON_BRIEF`: ~1,150 tokens.
- Fixed lesson template: ~1,635 tokens.
- Pedagogy block: **694–1,747 tokens** depending on level/subject/band.
- Subject rules, drawing rules and figures add the rest.

The base brief, adult pedagogy and K–12 subject pedagogy all restate the same principles in different words: objectives first, readiness-based scaffolding, worked examples fading with expertise, checking another way, not inventing facts, fitting the time. The semantic overlap is large even where exact wording differs.

There is also a brittle routing cost: for non-English goals the system cannot keyword-match the subject, so it sends **every** possible rule set. That is why a Spanish statistics lesson costs ~4.8k system tokens versus ~2.4k for an English history lesson.

**Recommendation**
- Create **one canonical teaching kernel**: objective → readiness → structure → examples → check → time → truthfulness.
- Reduce each subject/band to a compact **delta**: only what is distinctive for that subject and age. Remove anything already said by the kernel.
- Replace English keyword regexes in `subject-fit.ts` with structured tags emitted by the planner (quantitative, subject group, draws figures, proof method, reading level) with keyword fallback only when missing.
- Set a rendered-token ceiling in tests, per subject and band.

**Expected effect:** 30–40% shorter lesson instructions with the same unique guidance, and fewer contradictory or buried rules.

---

### 3. Session tutor carries optional "change lesson" and drawing grammars on every question

**Evidence**
- `withChangeRules` appends `CHANGE_RULES`, the unanswered-check guard and **the full lesson JSON** whenever the change gate is open (`api/session-ask.ts:176–180, 324–326`). That is the default during lesson reading, even for "why does this step work?" questions.
- `tutorSystemPrompt` always includes the full vector, graph, figure and artwork grammar. For an ordinary concept that is already **~1.9k system tokens**; geometry raises it to ~2.7k, plus worksheets ~2.9k.
- Drawing-specific base rules account for roughly **1.2k tokens** before any drawing is requested.
- The same prompt asks for replies usually under 150 words, so the instruction payload outweighs the task.

**Recommendation**
- Split the tutor into two modes:
  - ordinary Q&A: goal, concept, key ideas, learner brief, notes;
  - lesson editing: append `CHANGE_RULES` + lesson text only when the learner explicitly chooses "Change lesson" or when a cheap intent check detects an edit request.
- Send drawing grammar only on drawing turns; keep a one-line capability statement otherwise. The research tutor already uses this just-in-time pattern for figure help.
- Keep the full lesson out of ordinary tutoring; `keyIdeas` is already supplied.

**Expected effect:** roughly 25–45% smaller per-turn prompts for lesson Q&A, and clearer answers because the model is not also carrying an editing contract.

---

### 4. Practice generation always over-asks by 50%, including packs that almost never reject

**Evidence**
- `packs/generate.ts:152–153` asks for `need + ceil(need / 2)` for every pack.
- `skill` verification accepts every schema-valid item. `writing` only checks structural constraints for most items. For these packs the extra items are usually discarded without being used.
- Example: asking for 5 tasks requests 8. If all pass, 3 of 8 — **33% of output tokens** — are thrown away.

**Recommendation**
- Make oversupply pack-specific, or learned from the pack's measured rejection rate:
  - math / science / programming: keep or tune the current buffer;
  - writing / skill / art: request the exact count, then repair only if the validator rejects something.
- Track "accepted items per 1k output tokens" per pack.

**Expected effect:** 20–30% fewer practice output tokens for no-proof or low-rejection packs, with less filler dilution.

---

### 5. Grading asks for one holistic score, which is weak at the 80% mastery boundary

**Evidence**
- `GRADE_SYSTEM` asks for `{score, feedback, misconception}` and defines score as "the fraction of the rubric the answer genuinely satisfies".
- No per-criterion verdict, evidence, or score anchors are required. The same single score drives evidence, mastery and standing.
- The persona is "a fair, encouraging tutor"; encouragement is useful for feedback but can bias scoring.

**Recommendation**
- Require a rubric-level result first: `{criterion, verdict: met | partial | unmet, evidence}`; derive the numeric score in code from weights, or keep a holistic score but require explicit criterion verdicts as justification.
- Add score anchors around the mastery threshold, especially what distinguishes 0.6, 0.8 and 1.0.
- Split scoring calibration from feedback tone: accurate score, kind and useful wording.
- Run this schema through the existing second-opinion/appeal path and compare agreement rates before changing mastery rules.

This costs a small amount of output per grade but should improve consistency, explainability and trust in mastery decisions.

---

### 6. Output budgets are very loose, and retries echo the entire previous output

**Evidence**
- `LESSON_CALL.maxTokens = 48_000` (`session/llm.ts:48`). This is only a ceiling, but real usage shows it matters:
  - Claude Opus lessons averaged ~6.8k output tokens;
  - DeepSeek lessons averaged **15k**, with 11 of 17 above 10k and a maximum of **44.2k output tokens**.
- On an unusable reply, `jsonCall` resends the user prompt **plus the entire previous reply** (`session/llm.ts:109–112`). A malformed 40k-token lesson can therefore trigger a very large second call.
- `writeLesson` can also regenerate the whole lesson once for readability (`session/lesson.ts:169–190`).

**Recommendation**
- Scale `maxTokens` by lesson length (`short` / `standard` / `long`) and cap the echoed reply in repair calls, as the planner repair path already does.
- On parse/shape failure, retry only the affected fields when possible; otherwise send the error list plus a truncated excerpt, not the entire output.
- Add explicit per-section word/character budgets and tighten schema maxima for nested fields.
- Measure readability-rewrite and validation-repair rates before optimizing them further.

---

### 7. The prompt/evaluation loop could be more systematic

**Evidence**
- `DEFAULT_PROFILES` still assumes a lesson input of **1,500 tokens** and tutor input of **1,500 tokens** (`usage/estimate.ts:52–60`), while current lesson prompts are typically 3.4k–8.1k before sources, and research-tutor calls average tens of thousands. New learners therefore see low estimates until calibration kicks in.
- Prompt tests heavily pin exact rendered text hashes. That protects stability but does not measure whether a shorter prompt teaches better.
- LQ4 from the prior lesson audit is still open: the writer gets prerequisite *titles* only, not whether each prerequisite is mastered, in progress or unassessed. Adding that status is cheap and high-value for differentiation.

**Recommendation**
- Make baseline estimates prompt-aware, or recalibrate defaults from current rendered prompts. Keep calibration, but avoid misleading first-use estimates.
- Add a small offline golden-set evaluation for prompt changes: 20–40 fixed lesson/grading/planning cases scored for correctness, objective alignment, readability, feedback calibration and token cost. Run it alongside the structural hash tests, not instead of them.
- Add LQ4 prerequisite status to the lesson request.
- Remove minor duplication such as per-prompt language lines where the global American-English rule already applies.

---

## Suggested order of work

1. **Research-tutor retrieval-first default** — largest token reduction; validate synthesis questions.
2. **Just-in-time lesson-editing and drawing instructions in the session tutor** — large recurring saving; cleaner answers.
3. **Pack-specific practice oversupply** — small code change, immediate token and filler reduction.
4. **Consolidate the lesson teaching kernel + subject/band deltas** — biggest prompt-quality improvement; target 30–40% reduction.
5. **Rubric-level grading schema and score anchors** — strongest assessment-quality improvement.
6. **Tighter output budgets, capped repair echoes, prompt-aware estimates and a golden-set prompt eval.**

The highest-leverage principle is: **send each model only the rules and context needed for this turn, and keep the teaching contract in one shared place.** The current system has excellent verification and bookkeeping underneath; the prompt layer is where the next quality and cost gains are concentrated.
