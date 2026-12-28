# Audit: lesson cost

- **Audit date:** 2026-12-27
- **Audit type:** lesson-cost-audit
- **Auditor model:** openrouter/deepseek/deepseek-v4.1-flash-1214:tee (DeepSeek V4.1 Flash 1214, TEE)
- **Repository commit:** 8bdd5677 (branch `codex/t37-lesson-cost`)

This audit measures where a lesson's model tokens and cost go, using the local OpenMente usage ledger (`model_calls`), session/goal records, and stored build records (`build_records`) as read-only aggregate data. No application code changed.

**What was inspected:** aggregate rows from the local usage ledger (all-time through 2026-12-27), the associated goals/sessions and build-record steps, the model price table, the lesson call code paths (`packages/gateway/src/session/lesson.ts`, `packages/gateway/src/session/llm.ts`, `packages/gateway/src/packs/choice.ts`, `packages/gateway/src/session/lesson-prompt.ts`), and the local usage budget setting.

**Not inspected / privacy:** no learner answers, prompts, model replies, notebook text, credentials, API keys, or private filesystem paths were read or committed. Build records were queried only for step labels, character/token sizes, model names, and status. No live model calls were run. Future usage and provider-side caching internals were not tested. The build-record sample covers 55 lesson builds from 2026-12-18 to 2026-12-27, not every historical lesson.

## Important reconciliation with the task brief

The task brief cites a $0.25–1.91 lesson, a $90–204 linear-algebra goal, and a **$46 monthly budget at 93% used**. Those exact figures are **not reproduced by the local profile at this commit**:

| Quantity | Task brief | Local ledger/config |
|---|---:|---:|
| Lesson call / session range | $0.25–1.91 | See measurements below (lesson calls avg $0.092; lesson-call bundles up to $0.66; all calls in a lesson session avg $0.17) |
| Linear-algebra goal to finish | $90–204 | Goal has spent $2.85 so far; see projection below |
| Monthly budget | $46 (93% used) | Configured monthly budget is $1,000; December 2026 spend is $75.60 = 7.6% used |
| All-time ledger | — | 1,740 calls, 15.2M tokens, $75.60 (December only; ledger starts 2026-12-02) |

The local ledger therefore cannot confirm the brief's figures. They may come from another profile, time window, or model mix. Everything below reports what the local data actually shows and marks projections as estimates. If the budget really were $46, the local $75.60 December spend would be 164% of it and background preparation would already be paused; under the local $1,000 setting it is not.

## 1. Where the money goes: all-time ledger by call type

| Purpose | Calls | Input | Output | Cache read | Cache write | Cost | Avg cost/call |
|---|---:|---:|---:|---:|---:|---:|---:|
| `lesson` (written lesson) | 208 | 110,733 | 1,218,725 | 274,519 | 564,930 | $19.09 | $0.0918 |
| `lesson_guided` (guided lesson) | 31 | 80,868 | 220,087 | 21,248 | 4,959 | $0.15 | $0.0048 |
| `answer_check` (choice key checks) | 120 | 28,853 | 12,772 | 0 | 6,203 | $0.26 | $0.0022 |
| `figure_look` (vision look at drawn figure) | 49 | 196 | 51,842 | 23,124 | 97,465 | $1.33 | $0.0271 |
| `checks` (extra check questions) | 1 | 4 | 752 | 0 | 1,160 | $0.02 | $0.0209 |
| Proofs (SymPy / Python verifier) | — | — | — | — | — | **$0 model cost** | local CPU only |

The written lesson alone is **~92% of lesson-flow model spend** (`lesson` + `lesson_guided` + `answer_check` + `figure_look` + `checks` = $20.85; written lesson = $19.09, 91.6%). All other purposes together (tutor, practice, plans, standing, etc.) account for the rest of the $75.60 ledger.

### Model concentration (the dominant factor)

| Model (lesson + guided) | Calls | Avg output | Avg cost/call | Total cost |
|---|---:|---:|---:|---:|
| `anthropic/claude-opus-5-5` | 110 | 5,721 | $0.1324 | $14.56 (76%) |
| `anthropic/claude-fable-5-2` | 8 | 7,560 | $0.3089 | $2.47 |
| `anthropic/claude-sonnet-5-6` | 21 | 5,802 | $0.0738 | $1.55 |
| `anthropic/claude-sonnet-5-5` | 15 | 3,073 | $0.0349 | $0.52 |
| `openrouter/deepseek/deepseek-v4.1-flash-1214` (+ `:tee`, non-batch) | 47 | 10,680 (base) / 8,000 (`:tee`), combined ~10,338 | $0.0011 / $0.0092 | $0.10 |
| `openrouter/deepseek/deepseek-v4.1-flash-1214:batch` | 12 | 0 | $0 | $0.00 |
| Other / local / unpriced | rest | — | — | ~$0.03 |

The model switch already in the recent configuration (tutor role on Sonnet 5.6, then recent runs on DeepSeek Flash) visibly changed spend. Splitting the 163 sessions that have a lesson call by the UTC date of the session's lesson call (2026-12-23 boundary): before 2026-12-23 averaged **$0.216** all-calls cost (132 sessions, $28.50, mostly Opus 5.5); from 2026-12-23 onward averaged **$0.048** (31 sessions, $1.49). (By local -08 date the split is 135 sessions / $28.80 / $0.213 and 28 sessions / $1.19 / $0.042.) The last two ledger days (2026-12-26/27) recorded $0.04 and $0.01 of lesson-purpose spend. Model choice is the single largest lever by far.

## 2. Breakdown inside a lesson call: system prompt, request, output

From 55 lesson build records (47 successful written-lesson model steps with recorded system sizes; 45 also with recorded reply sizes):

| Component | Average characters | Estimated tokens | Share of billable input | Share of total cost (Claude list prices) |
|---|---:|---:|---:|---:|
| System prompt (instructions) | 13,982 | ~4,670 | ~67% of input | ~8–9% |
| User request (goal, concept, learner context) | 6,752 | ~2,255 | ~33% of input | ~4% |
| Billable input total | — | ~6,926 | 100% | ~13% |
| Output (includes model thinking/reasoning where billed) | reply avg 11,734 chars (45 recorded) | ~8,839 | — | **~87%** |

**Method / assumption:** token split inside input is estimated from character proportions using the observed ~2.98 chars per billable input token in the same build records; total input and output tokens are the ledger/build-record token values. Output cost share comes from applying the built-in Anthropic prices to the recorded tokens: output is $16.75 of ~$19.2 spent on Anthropic lesson calls (~87%). This is an estimate of the split, not a separate billing line.

Key observations:

- **Output length dominates cost on Claude** (5× the input price per token, and roughly 9k output tokens vs 7k input tokens per successful call). The system prompt looks large in raw tokens but is only about 1/7 of lesson cost at Claude prices.
- Output tokens include hidden reasoning. Average output by model in the recent records: Opus 5.5 ~5.4k, Sonnet 5.6 ~5.6k, DeepSeek Flash base model (12 steps) ~18.7k output with a reply averaging ~13.1k characters — the hidden reasoning makes DeepSeek's output token count much larger even though its price is tiny.
- System prompt and request sizes vary widely by subject/band (successful system steps median ~13.0k chars — 12,987 — max ~23.4k; including the 6 errored lesson steps the median is ~10.5k chars), so trimming has high variance by goal.

## 3. Extra calls: retries, simpler rewrite, more checks, proofs, choice keys, figure looks

### 3a. Calls beyond a session's first written-lesson call

Across 163 sessions with at least one `lesson` call (208 calls total):

| Calls in session | Sessions | Avg lesson cost | Output tokens |
|---|---:|---:|---:|
| 1 | 125 | $0.0734 | 4,600 avg |
| 2 | 34 | $0.2972 | 15,609 avg |
| 3 | 1 | $0.0305 | 63,736 avg |
| 4 | 3 | $0.0018 | 16,434 avg |

- **First `lesson` call per session:** 163 calls, **$14.35**, 831,742 output tokens, 752,765 context tokens.
- **Extra `lesson` calls (`rn ≥ 2`):** 45 calls in 38 sessions, **$4.74** (**24.8% of all lesson-purpose cost**), 386,983 output tokens (**31.7%** of lesson output), 197,417 context tokens.

What the extra calls are:

| Pattern | Sessions | Combined lesson cost | Reading |
|---|---:|---:|---|
| `ok>ok` (two successful calls) | 29 | $9.92 ($5.22 first + $4.70 retry); of these, **24 first calls wrote exactly 8,192 output tokens** (old output cap): $4.58 first + $4.16 retry = **$8.74**; the other 5 were $1.18 ($0.64 first + $0.54 retry) | Mostly retries after output cap in 24 of the 29 sessions; the first paid reply was truncated and replaced. |
| `error>ok` or `error>ok>error>ok` | 7 | ~$0.02 | Failed attempts; mostly zero-token transport errors, small paid output on one error. |
| `error>ok>ok` | 1 | $0.03 | Retry then another successful lesson call. |
| `ok>error` | 1 | $0.18 | Paid first call followed by a failed second call. |

The 45 extra calls' status breakdown: 41 `ok` ($4.74) and 4 `error` ($0). So **retry/regeneration cost, not transport failures, is the measurable waste**. The old 8,192-token cap retries in those 24 sessions cost $8.74 combined ($4.58 paid truncated first calls + $4.16 retry calls) — about 46% of all-time lesson cost ($8.74/$19.09). This is addressed going forward by the current `LESSON_CALL` ceiling (48,000 tokens; at the time of those recorded retries the limit was 8,000), but the lesson now risks long-output bloat instead (see recommendations).

**Caveat:** the ledger does not distinguish an automatic parse/shape repair from a readability rewrite or a user-triggered regeneration; they all record `purpose='lesson'`. Build records show only **1** explicit `Read the reply` retry in the recent 55 builds, recorded as cut off at the **8,000-token** limit; the current `LESSON_CALL` ceiling is 48,000 tokens.

### 3b. Simpler rewrite

`writeLesson` makes one extra `lesson` call when a grade-banded lesson measures as too hard to read. In the 55 stored builds:

- 3 builds measured reading difficulty; **0** were found too hard and triggered a simpler rewrite.
- The simple-rewrite path is therefore **negligible in this sample** (it applies only to grade-banded goals; most goals here have no grade band). If it does trigger, its cost is one more full lesson call (~$0.07–0.13 on Sonnet/Opus, estimated from measured call averages), not a large recurring share here.

### 3c. More checks (extra check questions for uncovered objectives)

- All-time ledger: **1** `checks` call, $0.0209.
- Recent 55 builds: 45 records reached `Match check questions to objectives`; all reported "Every objective has a check question"; **0** `checks` calls.
- Expected impact is tiny; keep the safety net for the rare uncovered objective.

### 3d. Proofs

- Worked-example and check-question proving uses the local SymPy/Python verifier, **not a model** — $0 ledger cost.
- Recent builds: worked examples were recorded in 55 proof steps: **23** had all examples proved right (16×3/3, 5×2/2, 2×4/4), **31** had none proved right (25×0/2, 6×0/3), and **1** dropped 3 wrong answers. Check questions were recorded in 45 proof steps: **44 of 45** kept all questions written, and **1** kept 2 of 3 and dropped 1.
- Failed proofs drop items or remove answers; they do not by themselves add model cost. The separate model-side check is the choice answer-key check below.

### 3e. Choice answer-key checks

- All-time `answer_check`: **120 calls, $0.26** (average $0.0022).
- **101 calls ($0.19) belong to sessions that also have a lesson call**; the rest are practice/standing/etc.
- In the recent 55 builds, 39 `answer_check` calls were recorded, usually on the grader model (cheap relative to the lesson writer). Cost is already low, but it is a clean candidate for the cheapest reliable independent model.

### 3f. Figure looks

- All-time `figure_look`: **49 calls, $1.33** (avg $0.027).
- **22 calls ($0.70)** belong to sessions with a written lesson; the rest are tutor/app figure flows.
- Recent 55 builds: 13 `figure_look` model steps, costing roughly $0.009/call on Sonnet 5.6 vs $0.032/call on Opus 5.5 (from the last-7-days model split). This is a low-risk place to use a cheaper vision model, but it is only a few percent of lesson-flow cost.

## 4. Prompt caching behavior

- All `lesson` calls paid **564,930 cache-write tokens** and read **274,519 cache-read tokens**; restricting to successful `ok` calls gives **536,091 cache-write / 267,312 cache-read tokens**.
- In the 29 `ok>ok` retry pairs, retries did read cache: **110,350 cache-read tokens vs 24,164 cache-write tokens** on the second call, versus first calls' 67,564 read / 61,692 write. Caching works within a session/within the 5-minute TTL, especially for retries.
- Across separate lessons it is weak because the system prompt is rebuilt per goal/concept and includes dynamic context, so a fresh lesson pays a cache write rather than reusing a shared prefix. The static portion of the template and pedagogy is mixed with per-lesson text instead of being a stable cached block.
- Because input+cache is only ~13% of Claude lesson cost, caching is a **modest** lever (likely single-digit % of lesson cost for one-off lessons), and larger only when several lessons are prepared back-to-back within the cache TTL or when retries occur. Providers without prompt caching (e.g. DeepSeek routes here) gain $0 from it.

## 5. Linear-algebra goal: measured spend and projection

The linear-algebra goal (`become-competent-at-linear-algebra`) has **26 required concepts, 115.5 estimated hours, 0 concepts mastered**, and 30 recorded sessions with model calls:

- Actual spend to date: **$2.85** across 73 calls: `lesson` $1.58 (36 calls), `practice` $0.50 (7), `plan` $0.43 (3), `standing` $0.18 (9), `tutor` $0.11 (10), `checks` $0.02 (1), `answer_check` $0.01 (5), `sources` $0.01 (2).
- The brief's $90–204 to finish is a projection, not recorded spend. The app's time-fit adds 25% practice overhead (`PRACTICE_OVERHEAD = 1.25` in `packages/gateway/src/planner/timefit.ts`): 115.5 study hours → **144.4 totalHours**. At ~1-hour sessions that is ~116 sessions if counting study hours only, or ~144 using totalHours — roughly **116–145 sessions** (no 0.9 downward multiplier is applied here).
  - At the pre-2026-12-23 UTC observed average of $0.216 per lesson-flow session (Opus-heavy, 132 sessions): **~$25–31**.
  - At the post-2026-12-23 UTC observed average of $0.048 per lesson-flow session (Sonnet/DeepSeek, 31 sessions): **~$6–7**.
  - At the brief's assumed $0.25–1.91 per lesson: **~$29–277**.
  - To reach $90–204 over 116–145 sessions requires **~$0.62–1.76 per session** — plausible for Opus with long/retried lessons or expensive models, but above the measured average in this ledger. Treat $90–204 as a high-end model-mix estimate, not a local measurement.
- Assumption caveat: session length, number of sessions per concept, and future model prices all change this projection; current progress is near zero, so any future spend is still unconstrained by observed linear-algebra behavior.

## 6. Proposed cuts, ranked by expected impact vs risk

All percentages below are estimates derived from the estimated splits above unless labelled measured. None were applied in this audit.

| Rank | Cut | Expected impact | Risk | Evidence / how to validate |
|---:|---|---|---|---|
| 1 | **Shorten lesson output** (word/character budgets per section, tighter schema maxima, keep 48k ceiling for safety but ask for compact prose/examples; measure reply length) | Output is **~87% of Anthropic lesson cost**; trimming output 20–30% should cut lesson cost by roughly 15–25% (estimate). Biggest cost lever that does not require changing model. | **Medium** — could reduce lesson richness or trigger shape repairs if too tight. Validate on golden lessons for quality/objectives coverage. | Build-record avg ~8.8k output tokens vs ~4.7k system + 2.3k request. DeepSeek outputs ~18.7k incl. reasoning. |
| 2 | **Drive retries/extra lesson calls to zero** (avoid truncation by right-sizing `maxTokens` to lesson length, cap echoed reply in repair calls as planned, compact JSON schema, fix malformed outputs) | Extra `lesson` calls are **24.8% of lesson spend** (measured, $4.74 of $19.09); old 8,192-cap retries alone account for ~$8.74 combined in 24 sessions ($9.92 in all 29 `ok>ok` sessions). Removing avoidable retries saves up to ~20% of lesson cost; with the current 48k cap already in place, re-measure the current retry rate first (estimate: remaining savings smaller, ~5–15%). | **Low** — repairs remain only for truly unusable replies; keep the retry safety net. | Ledger extra-call share and 24/29 cap-hit pattern; build-record 1 `Read the reply` retry (8,000-token limit at the time) in 55 recent builds. |
| 3 | **Route non-writing calls to the cheapest independent adequate model** (`answer_check`, `figure_look`, `checks`, simpler rewrite, `transcript`, guided-lesson frame if quality holds) | Current total for these is small (measured all-time: answer_check $0.26, figure_look $1.33, checks $0.02, lesson_guided $0.15 = ~8% of lesson-flow spend). Moving remaining Opus/Sonnet calls on these to Haiku/DeepSeek/cheap-vision could save ~$1–1.5 all-time (estimate), and caps future growth as usage scales. | **Low–medium** — answer-key check must remain independent of the writer (use a cheap but different model); figure looks need vision quality. | Model table; 101 answer_check and 22 figure_look calls already inside lesson sessions, still mostly on Sonnet/Opus historically. |
| 4 | **Cache a stable system prefix across retries and prepared-ahead lessons** (separate template/pedagogy/subject rules from per-goal/per-concept text, add explicit cache breakpoint, keep static prefix first; prepare multiple lessons within the 5-minute TTL) | Input+cache is **~13% of lesson cost** (estimated split ~87% output); if most system tokens (~67% of input) are read from cache on retries/consecutive prepared lessons instead of written, expected saving is ~5–10% of lesson cost in favorable bursts, less for isolated lessons (estimate). | **Low–medium** — caching does not alter lesson content; only helps providers with caching and within TTL, and has a small write premium. | Observed retry pairs read 110k cache tokens vs 24k written; separate lessons pay writes; system ~4.7k tokens. |
| 5 | **Use a cheaper model for the lesson writer where quality holds** (e.g. Sonnet 5.6 instead of Opus 5.5, or Flash-class models for low-stakes/refresher/short lessons; keep stronger models for proof-heavy/math lessons) | **Largest raw reduction**: measured avg lesson-call cost Opus 5.5 $0.132 vs Sonnet 5.6 $0.074 (~44% lower) and DeepSeek Flash ~$0.001 (>99% lower); model switch already moved session average from ~$0.216 to ~$0.048. Could cut 40–90% on affected lessons (estimate). | **High** — lesson teaching quality and JSON reliability can drop; needs a small side-by-side eval (correctness, objective coverage, readability, proof pass rate) before broad routing. | Model concentration table; recent cost drop after model switch. |
| 6 | **Trim duplicated system/request instructions** (one canonical teaching kernel + compact subject/band deltas; remove repeated context as proposed in the prompt audit) | System is ~67% of input but input is only ~13% of lesson cost, so direct cost saving is only ~3–5% (estimate). Main value is quality/clarity and a smaller cached prefix. | **Low** — wording change; guard with prompt/golden tests. | Build-record system/request split; prior prompt-token audit. |

**Suggested order:** do **1 and 2 first** (largest measured/estimated savings with no change to model quality), then **3 and 4** (cheap, bounded, low risk), and gate **5** behind a lesson-quality evaluation. **6** is worth doing mainly for prompt clarity and to make caching easier.

## 7. Assumptions and limits of this report

- Ledger totals are point-in-time (through 2026-12-27) and include only one profile's local data; a different profile, date range, or model configuration can produce the brief's $0.25–1.91 and $46/93% figures.
- System-vs-request token split is estimated from character proportions in 47 recent build-record steps, not a per-token instrumentation split.
- Output cost share uses current built-in Anthropic prices applied to recorded tokens; actual billed cost for non-Anthropic routes may differ or be unpriced.
- Extra-call/retry causes cannot all be classified from `model_calls` alone; build records only cover 55 recent builds. Some old `ok>ok` pairs are inferred as cap retries from their exact 8,192-token output (24 of the 29 `ok>ok` sessions).
- No conclusion here judges live lesson quality; the model-routing cut specifically needs an evaluation before adoption.
