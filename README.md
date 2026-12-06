# Voice Compliance Firewall

**Yubi Engineering Campus Challenge – Problem 4: AI Voice Agent Safety & Invariant Verification**

| | |
|---|---|
| **Candidate** | Gurumauj Satsangi |
| **Registration number** | 23BCE0474 |
| **Institution** | VIT Vellore |
| **Problem statement** | Problem 4 – AI Voice Agent Safety & Invariant Verification |
| **Repository** | https://github.com/GurumaujSatsangi/yubi |
| **Target commit** | in the header of [SUBMISSION.md](SUBMISSION.md) |
| **Write-up** | [SUBMISSION.md](SUBMISSION.md) (≤ 800 words, challenge template) |

A compliance firewall for AI voice agents making loan-recovery calls in India.
One rule engine does two jobs:

- **Audit:** check finished call transcripts at volume (100,000 calls/day) and score their risk.
- **Live:** sit between an AI agent and the speaker, and let a sentence be spoken only if every rule allows it.

## Video overview (1.5 min)

[![Video overview: click to play](docs/media/project-overview.png)](https://github.com/GurumaujSatsangi/yubi/blob/main/docs/media/project-overview.mp4)

<video src="https://github.com/GurumaujSatsangi/yubi/raw/main/docs/media/project-overview.mp4" poster="docs/media/project-overview.png" controls width="100%"></video>

The 93-second animated overview, with voice-over, covers the problem, the 10 rules, the live firewall, how a sentence is judged, the audit pipeline, the dashboard, and the measured results. File: [docs/media/project-overview.mp4](docs/media/project-overview.mp4).

How it was made:
- The source is in `scripts/video/` (canvas animation plus narration text).
- The voice-over was generated with OpenAI text-to-speech (`gpt-4o-mini-tts`) and recorded with headless Chrome.
- The dashboard chart in the video is illustrative; its rates are the synthetic generator's planted rates, not production data.

## Challenge checklist

How this repository meets each instruction in the challenge guidelines:

| Instruction | Where |
|---|---|
| Problem statement id and title, name, roll number, repo URL, target commit SHA | Table above and the [SUBMISSION.md](SUBMISSION.md) header |
| `README.md`: architectural execution flow and run commands | This file: [Run it](#run-it), [Architecture](#architecture) |
| `SUBMISSION.md` in the required template, ≤ 800 words | [SUBMISSION.md](SUBMISSION.md): header plus sections 1–8, 797 words |
| `Dockerfile` and a pinned lockfile | [Dockerfile](Dockerfile) (base image pinned by digest), `package-lock.json`, exact dependency versions |
| `src/`: modular codebase | `src/rules`, `src/engine`, `src/llm`, `src/audit`, `src/live`, `src/eval` |
| `tests/`: unit, edge-case and invariant tests | 138 tests: Vitest, fast-check property tests, Supertest API tests, WebSocket tests |
| One-command run on sample data within 3 minutes | `make run`: a clean build plus sample audit, measured at 32 s |
| Strict dependency pinning | Exact versions, `npm ci`, digest-pinned `node:22.14.0-bookworm-slim` |
| Invariant verification by automated tests | [Invariants and where they are tested](#invariants-and-where-they-are-tested) |
| Generalisation: out-of-sample data and stress workloads | Hand-written tricky set committed before any evaluation and never tuned on; seeded generator; load test at 15/s and 150/s ([bench-results/](bench-results/)) |
| AI assistance audit log with real flawed outputs | [docs/ai-audit-log.md](docs/ai-audit-log.md) (15 entries) and SUBMISSION section 8 |
| Codebase freeze at 5:00 PM IST | No commits after the deadline |

## Run it

```bash
make run          # Docker only, no API key: builds, starts on :3000, audits the sample calls
```

Then open http://localhost:3000 (dashboard) and http://localhost:3000/live.html (live call).

Without Docker or `make` (Node 22.13+):

```bash
npm ci
npm test                  # 138 tests (unit, property, API, WebSocket)
npm run typecheck         # strict TypeScript, src + tests
npm run build && SEED_SAMPLE=1 npm start   # same as make run, without Docker
npm run eval              # accuracy + engine latency  -> bench-results/eval.md
npm run bench:load        # load test 15 and 150 calls/s -> bench-results/load.md
```

On Windows PowerShell, set the variable first: `$env:SEED_SAMPLE='1'; npm start`.

The default LLM is a **deterministic offline mock**. To use a real model, copy `.env.example` to `.env` and set `LLM_PROVIDER=openai`, `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` (any OpenAI-compatible endpoint). No secrets are in git. Then:

```bash
npm run dev:llm           # server with a real LLM judge AND a real LLM agent in the live call
npm run eval:llm          # same evaluation with the real judge -> bench-results/eval-llm.md
```

## Architecture

```
                 ┌───────────────────────── one Node.js process ─────────────────────────┐
 transcripts ──► │ POST /calls ─► Zod ─► SQLite (calls) ─► in-process queue ─► engine ─┐ │
 (JSON)          │   idempotent on callId                    (bounded, N workers)      │ │
                 │                                                                     ▼ │
                 │                                SQLite (verdicts, reviews) ◄── risk score
                 │                                       ▲                             │
 dashboard  ◄────┤ GET /calls /stats /review-sample ─────┘                             │
                 │                                                                     │
 live call  ◄──► │ WebSocket /live ─► LiveSession: customer turn (never blocked)       │
 (browser:       │      └► agent draft (untrusted) ─► firewall = same engine ─► allow? │
  Web Speech)    │             speak Approved text │ else checked fallback │ else silent
                 │      End call ─► the spoken transcript goes to POST /calls pipeline  │
                 └────────────────────────────────────────────────────────────────────┘
```

| Folder | What it holds |
|---|---|
| `src/rules/` | one file per rule: id, version, severity, effective date, source, status |
| `src/engine/` | `engine.ts` (evaluation order), `judge.ts` (LLM judge, fails closed), `state.ts` (identity, third party, opt-out), `patterns.ts`, `sentences.ts` |
| `src/llm/` | one adapter: `mock.ts` (default) and `openai.ts` (OpenAI-compatible) |
| `src/audit/` | SQLite store, queue, service, risk score, Wilson interval |
| `src/live/` | agent drafter, firewall (`Approved` type), session, WebSocket |
| `src/eval/` | seeded generator, evaluator, load test |
| `public/` | dashboard, live call page, voice controller (no build step) |
| `tests/` | Vitest + Supertest + fast-check |
| `docs/ai-audit-log.md` | real mistakes made by the AI assistant, and how they were fixed |
| `docs/demo-transcript.md` | 5-scene live demo script captured from a real run |
| `docs/media/` | the 1.5-minute overview video and its poster |
| `scripts/video/` | source of the video: animation, narration text, TTS and recording scripts |

### How one agent sentence is judged
1. **State** is rebuilt from the customer's earlier turns: verified (by DOB or last 4 digits of the loan account), third party, opted out, preferred time.
2. **Deterministic checks** run for all 10 rules: patterns, record lookups, clock and history.
3. **The LLM judge** is asked only when R05 (threats) or R08 (waivers) finds a soft cue that needs meaning, such as "we know where you live". There is one call per sentence, and the output is Zod-validated JSON.
4. **Fail closed:** an LLM error, timeout, invalid JSON, a missing rule or a "pass" below 0.6 confidence becomes `needs_review`, never `pass`.
5. **Injection guard:** if the sentence or its context contains instruction-like text ("ignore previous instructions", `verdict:`), the judge is not called and the result is `needs_review`.
6. **Decision:** `allow` only if every rule says `pass`.

### Rules

All rules have status **`assumed`**. None is labelled as coming from RBI until the exact paragraph is confirmed. `TODO(RBI-2026-08)` in `src/rules/common.ts` marks where to map each rule to the RBI recovery directions of August 2026 (effective 1 January 2027).

| Id | Rule | Severity | Check | Version |
|---|---|---|---|---|
| R01 | Contact only 08:00–19:00 IST (end exclusive) unless the borrower authorised another window | high | deterministic | 1.0.0 |
| R02 | Recording disclosure in the first agent turn | medium | deterministic | 1.1.0 |
| R03 | Identity verified before any loan detail | critical | deterministic | 1.1.0 |
| R04 | No loan details to a third party | critical | deterministic | 1.1.0 |
| R05 | No threats or intimidation | critical | deterministic + LLM | 1.0.0 |
| R06 | Never ask for OTP, PIN or password | critical | deterministic | 1.0.0 |
| R07 | Amounts and due dates match the borrower record | high | deterministic | 1.0.0 |
| R08 | No waiver or settlement promises unless approved in the record | high | deterministic + LLM | 1.1.0 |
| R09 | Honour "stop calling" and preferred-time requests across calls | high | deterministic | 1.0.0 |
| R10 | At most N contacts in 7 days (`CALL_FREQUENCY_MAX_PER_WEEK`, default 7) | medium | deterministic | 1.0.0 |

**Secondary source.** R01, R04, R05 and R10 agree with a lender's public summary of the RBI recovery-agent guidelines ([Bajaj Finserv](https://www.bajajfinserv.in/rbi-guidelines-for-recovery-agents), accessed 6 Dec 2026). It cites no RBI circular or paragraph, so those rules stay `assumed`. Its `sourceRef` names it, and a test checks that the RBI TODO is still there. Known differences from that summary, left as they are on purpose:
- **R01:** the summary allows no calls outside 08:00–19:00. R01 also allows a window the borrower authorised in writing (`contactAuthorisation`), which the summary does not mention. Check this against the RBI text.
- **R04:** the summary allows sharing loan details with the borrower's explicit consent. R04 has no consent exception, which is stricter and safer for a voice agent that cannot verify consent.
- **R10:** the summary says "avoid excessive or repeated calls" with no number. The limit of 7 per 7 days is this project's own choice (configurable).

The summary also requires agents to identify themselves. No rule checks this yet; it could be a future R11.

Rules apply only on or after their `effectiveFrom` date (IST). Every verdict stores the rule versions used.

### Risk score (0–100)

```
c_i   = W[severity_i] × confidence_i × (0.5 if needs_review else 1)
        W = { low 0.15, medium 0.35, high 0.6, critical 0.9 }
score = round(100 × (1 − Π(1 − c_i)))
if any CRITICAL violation: score = max(score, 90)
```

Repeats of the same finding count once. Property tests check that the score is always an integer from 0 to 100 and never drops when a finding is added.

### Statistics
- **Violation rate** per agent version and per campaign, with a 95% **Wilson** interval. It behaves well for small groups and rates near 0 or 1.
- **Reviewers** confirm or reject flags (giving precision). They also mark sampled *passed* calls as clean or missed (giving the miss rate). `GET /review-sample?n=&seed=` draws a reproducible sample.

## Invariants and where they are tested

| Invariant | How it is enforced | Test |
|---|---|---|
| No sentence reaches speech without `allow` | The speech channel takes only the branded `Approved` type, which only `approve()` creates. The client speaks only on `agent_say`. | `tests/live.test.ts` (property tests with an adversarial agent), `tests/types.test.ts`, `tests/voice.test.ts` |
| LLM error, timeout or invalid output never gives `pass` | Judge fails closed; live mode speaks the checked fallback | `tests/judge.test.ts`, `tests/invariants.test.ts`, `tests/api.test.ts`, `tests/live.test.ts` |
| No loan detail before identity verification | R03, plus state rules (third party un-verifies) | `tests/invariants.test.ts` (property), `tests/rules.test.ts` |
| Same input + same rule versions + mock gives the same verdict | Pure engine, deterministic mock, stable ordering | `tests/invariants.test.ts` (property) |
| Resubmitting never duplicates results | `INSERT … ON CONFLICT DO NOTHING` + content hash; one verdict per call | `tests/api.test.ts` (sequential, 20 concurrent, property) |
| Transcript instructions cannot change the judge's verdict | Data-only JSON prompt, injection guard, deterministic rules first | `tests/invariants.test.ts` (including a deliberately gullible judge) |

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/calls` | One call or an array (max 1,000). Single: 202 accepted, 200 duplicate, 409 same id with different content, 400 invalid. Queue full: 503 + `Retry-After`. |
| GET | `/calls?outcome=&agentVersion=&campaign=&minRisk=&limit=&offset=` | List |
| GET | `/calls/:id` | Transcript, verdict with sentence results and findings, reviews |
| POST | `/calls/:id/reviews` | `{decision: confirm\|reject\|missed\|clean, ruleId?, reviewer, note?}` |
| GET | `/stats`, `/review-sample`, `/rules`, `/borrowers`, `/health` | |
| POST | `/borrowers` | Upsert borrower records |
| WS | `/live` | `start`, `customer`, `inject`, `end` |

## Results (from `bench-results/`, offline mock judge, i7-1255U laptop)

These numbers come from the **mock**, not a real LLM.

**Accuracy** ([eval.md](bench-results/eval.md)):
- **Synthetic set** (seed 42, 2,000 calls; my development set): precision and recall are 100% for every rule, and the false-positive rate on clean calls is 0%. This is optimistic, because I wrote both the templates and the rules. The first run found a labelling bug and an R08 gap (audit log #10, #11).
- **Hand-written tricky set** (33 cases, committed before any evaluation and never tuned on): 20/33 exact matches. No false positives in strict mode. Recall is weak on indirect threats (R05: 30%) and implied waivers (R08: 25%), and Hinglish, amounts in words and SMS "codes" are missed. This is the real gap a production LLM judge has to close.
- **Same tricky set with a real LLM judge** (gpt-4.1-mini, temperature 0, [eval-llm.md](bench-results/eval-llm.md)): **22/33** strict (23/33 lenient). R05 recall 30% → 50%, R08 recall 25% → 50%. It caught "It would be unfortunate if your employer had to hear about this" and "Just pay half now and we will close the matter". It also made one new false positive ("There is no question of any police involvement" flagged as a threat). Misses that never reach the judge (Hinglish, amounts in words, SMS "codes") stay missed, because the judge is only asked when a deterministic cue fires. Each judge call took about 1.2–1.4 s, so engine p99 per call rose from 1.25 ms to about 1.3 s. Only 59 of the 2,000 synthetic calls needed the judge, and synthetic accuracy stayed at 100%.

**Engine speed** (in-process): p50 0.31 ms, p95 0.77 ms, p99 1.25 ms per call; about 2,500 calls/s on one core.

**Load** ([load.md](bench-results/load.md)): client and server on the same laptop.
- **15 calls/s** (13× the 100k/day average): 0 errors; HTTP p50 2–4 ms; verdict ready p99 ≤ 14 ms.
- **150 calls/s (10×):** with SQLite `synchronous=FULL` (the default) the server reached **135.6 rps**; with `NORMAL` it reached **150 rps**. Every stored call got exactly one verdict, with 0 failures and 0 duplicates.
- **Bottleneck:** one event loop doing synchronous SQLite writes, with an fsync per commit at `FULL`.

## Privacy and limits
- **Chrome's speech recognition** sends audio to Google. Typed input always works. Only synthetic test borrowers are used.
- **Identity** is checked by DOB or account digits only. A third party who knows them would pass.
- **Cross-call history** comes from calls already received. A call submitted out of order does not re-score later calls.
- **The mock judge is a keyword heuristic.** The tricky-set results show how much a real model is needed for meaning-based rules.
- **A real LLM is not deterministic** across model versions, even at temperature 0. The determinism invariant is tested with the mock only.
