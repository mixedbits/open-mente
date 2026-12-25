# Experiment: math checker vs. asking the model

**Do not merge: experiment for numbers only.** The question: is the WebAssembly math checker worth what it adds to
the app, compared with cutting it and having the app's configured grader model check the same things?

Script: [`packages/gateway/scripts/exp-checker-vs-llm.ts`](../../packages/gateway/scripts/exp-checker-vs-llm.ts).
Raw results: [`checker-vs-llm.json`](checker-vs-llm.json). Run on 2026-12-19, macOS arm64, release build.

## Headline

| | Checker (today) | Model instead |
|---|---|---|
| Size in the `.app` | 106.1 MB of 236.6 MB (45%) | 0 (app: 130.5 MB) |
| Size in the `.dmg` (UDZO) | about 42 MB of the compressed image (43%) | released DMG 89.4 MB, about 51 MB without it |
| Cost per check | $0 | $0.0033 on average (225 input, 120 output tokens) |
| Extra cost per math lesson | — | about $0.016 (5.4 checks); a lesson build costs about $0.38 today, so +4% |
| Extra cost per math practice session (5 problems) | — | about $0.04 (about 11 checks: proofs, rejected drafts, grading) |
| Extra cost per month at current usage | — | about $2.60 (about 830 checks), **2.6% of the current ~$99/month** |
| Extra tokens per month | — | about 190K input, 100K output (+2% input, +3% output over today's ~9.3M / 3.6M) |
| Time per check | 21 ms median (max 0.5 s), first check after launch 15 ms to 1.3 s | 1.6 s median (max 3.9 s) |
| Works offline | yes | no (unless a local model is set up) |
| Agrees with the checker (32 sample jobs) | — | 30 of 32 (94%) |
| Right by hand-worked answer | 31 of 32 | 31 of 32 |

The experiment spent **$0.106** (32 calls, 7,201 input and 3,839 output tokens, one call per job, no retries).

## What the checker does today

Every call goes through `Verifier.call` (`verify/verifier.ts`):

| Job | Where | Checker calls | Model calls instead |
|---|---|---|---|
| Lesson worked example (math) | `session/lesson-prove.ts` `computedExample`, `om_check` exact | 1 per example | 1 |
| Lesson worked example (programming) | `lesson-prove.ts` `ranProgram`, `om_run_code` | 1 | 1 (the model reads the code; nothing runs) |
| Lesson check problem (math / science) | `lesson-prove.ts` `computeAnswer`, `om_check` within 1e-3 / `om_check_quantity` within 1% | 1 | 1 |
| Lesson or practice multiple choice with values | `packs/math/pack.ts` `verifyMathChoice` | 1 per option (4) | 1 |
| Practice / worksheet / assessment item (math) | `packs/math/pack.ts` `verifyItem`, `om_check` (or `om_run_code` for code items) | 1 per drafted item, rejected ones included | 1 |
| Practice item (science) | `packs/science/pack.ts`, `om_check_quantity` / `om_balance` | 1 | 1 |
| Grading a learner's answer (math numeric / expression, code) | `gradeMathItem`, `om_grade` / `om_run_code` | 1 per answer | 1 |
| Grading a learner's answer (science) | `packs/science/pack.ts`, `om_grade_quantity` / `om_grade_balance` | 1 | 1 |
| Programming pack: items, choices with code, learner code | `packs/programming/pack.ts` | `om_run_code` | no real replacement: nothing would run the learner's code |

Multiple-choice items already get one model call besides the checker (the answer-key check, `answer_check`, which
on the configured model averages 254 input and 88 output tokens, about $0.003, in the usage ledger).

Volume over the 17.3 days of recorded use (2026-12-02 to 12-19), from aggregate counts only: 41 lessons (35 math),
holding 95 proved math worked examples, 70 math and 6 science check problems, 23 math multiple-choice checks; 208
math and 10 science problems kept, with at least 33 drafts rejected; 35 math answers graded by the checker. That is
about 480 checks (lower bound: worked examples dropped while a lesson was built aren't counted), or about 830 a
month. Current spend over the same days: $57.25, about $99 a month.

## Sample jobs and results

32 jobs, written for this experiment or taken from the gateway's tests (`verify/verifier.test.ts`,
`verify/science.test.ts`); no learner data. Each ran once on the checker the app ships and once through the grader
role's model chain (the app's configured model), with `jsonCall` as the answer-key check makes it: a short system
prompt, the problem and the stated (or learner's) answer, and a JSON verdict with the model's own value.

| Kind | Jobs | Avg input / output tokens | Avg cost | Model time | Checker time | Agrees |
|---|---|---|---|---|---|---|
| Lesson worked example | 6 | 243 / 76 | $0.0025 | 1.1 s | 23 ms | 5/6 |
| Lesson check problem | 3 | 203 / 89 | $0.0026 | 1.5 s | 7 ms | 3/3 |
| Practice item (incl. statistics) | 7 | 208 / 95 | $0.0027 | 1.3 s | 88 ms | 7/7 |
| Multiple choice (4 options) | 2 | 225 / 246 | $0.0058 | 2.6 s | 143 ms (4 calls) | 2/2 |
| Grading an answer | 7 | 235 / 152 | $0.0040 | 2.2 s | 25 ms | 6/7 |
| Science (units, balancing) | 5 | 242 / 129 | $0.0035 | 1.9 s | 36 ms | 5/5 |
| Code (run tests) | 2 | 190 / 128 | $0.0033 | 2.0 s | 8 ms | 2/2 |
| **All** | **32** | **225 / 120** | **$0.0033** | **1.7 s** | **45 ms** | **30/32** |

Both sides caught every planted error: a missed chain rule, a sign slip in integration by parts, circumference
given for area, a discount and tax added instead of multiplied, the binomial mean given as its variance, a
multiple-choice question with two right options, a dropped middle term, 0.7 for 0.75, a tangent line's sign,
cm for cm², metres for seconds, and an off-by-one loop.

The two disagreements:

- **`ex-quadratic`:** a worked example answering "x = 2, x = 3" for x² − 5x + 6 = 0. The checker can't read that
  form ("2, 3" and "{2, 3}" pass), so the lesson would drop a correct example. The model accepted it.
- **`gr-expanded-form`:** a learner answers "(x+1)^2" to "Expand (x + 1)^2". The checker marks it right (it is
  equal); the model marks it wrong (it isn't expanded). Which is right depends on the question; the checker only
  ever judges value, not form.

The model also read units, percent, degrees given in radians within tolerance, ms for s, scientific notation, and a
balanced but not simplest equation the same way the checker does.

## Caveats

- 32 jobs, one run each: enough for cost and latency, not for error rates. The model's answers can vary from run
  to run; the checker's don't.
- Real lesson examples and items are longer than the samples (about 500 to 1,000 characters each against about
  200), which would add roughly 150 input tokens, about $0.0006, per check: about $0.50 a month more.
- Calls here were one item each. Batching a lesson's or a practice set's checks into one call would cut repeated
  instructions, but output (most of the cost) stays.
- Costs use the provider's list prices in the gateway's built-in table (`usage/prices.ts`). Monthly figures scale
  the 17.3 recorded days to 30.

## Bundle

Measured on the release build (`apps/desktop/src-tauri/target/release/bundle/macos/OpenMente.app`):

| Part | Bytes |
|---|---|
| `Contents/Resources/checker/checker.cwasm` (CPython + SymPy snapshot, compiled) | 76,136,320 |
| `Contents/Resources/checker/lib` (Python standard library and SymPy, mpmath, the checks; 1,148 files) | 23,164,418 |
| `Contents/MacOS/openmente-checker` (Rust program with wasmtime, no compiler) | 6,827,424 |
| **Checker total** | **106,128,162** |
| Whole `.app` | 236,610,142 |
| `.app` without the checker | 130,481,980 |

DMG: the released image is 89,372,972 bytes. Built the same way (UDZO) from the app with and without the checker,
the images were 97,976,546 and 55,845,881 bytes: the checker is about 42 MB, 43%, of the compressed image, so the
released DMG would be about 51 MB without it. Cutting it removes wasmtime (it lives only in `openmente-checker`)
and the Python runtime; the gateway and desktop binaries don't change.

## What cutting it would also change

- Math answers would be graded by a model: about 2 s per answer instead of instant, a model call per answer, and
  no grading without a connection or a local model.
- Programming items and examples couldn't be run: their proof and the grading of learner code rely on
  `om_run_code`. A model reading code is not running it.
- Proof would no longer be independent of the writer: the same model family would write and check.

## Reading

In money, the checker saves about $2.60 a month at current usage (2.6% of spend), about 1.6 cents per lesson. That
alone wouldn't justify 106 MB. What it also buys is speed (milliseconds against about 2 seconds a check), working
offline, the same answer every time, and running code, which a model can't replace. Accuracy on this small sample
was even.
