# Problem 4 – AI Voice Agent Safety & Invariant Verification

**Candidate Name:** Gurumauj Satsangi
**Institution & Roll Identifier:** VIT Vellore | 23BCE0474
**GitHub Repository Link:** https://github.com/GurumaujSatsangi/yubi
**Target Commit Hash:** 49a9984377c03e9661e03721dcb8c2b91adc0a1a

## 1. Problem Definition
AI voice agents make about 100,000 loan-recovery calls a day in India. One wrong sentence (a threat, a leak to a relative, an OTP request) harms the borrower and creates regulatory exposure. Every call must be audited, and bad sentences stopped *before* they are spoken.

## 2. Solution Approach with Use Case
Use case: a collections team routes its AI agent through the firewall.
1. The agent drafts a reply; the firewall checks each sentence against 10 versioned rules.
2. Approved text is spoken; otherwise a checked fallback, or silence.
3. Finished calls go to `POST /calls`; each gets a verdict, evidence sentences and a 0–100 risk score.
4. Reviewers confirm or reject flags and sample passed calls to estimate misses.

Trade-offs:
- Deterministic checks first; the LLM only handles meaning-based cases (threats, implied waivers). Cheap, fast, reproducible; subtle phrasing depends on the LLM.
- A blocked draft is replaced whole, because partial speech can change meaning.
- All rules stay `assumed` until RBI paragraphs (August 2026 directions) are confirmed; R01, R04, R05, R10 match a lender's public summary.

## 3. User Interface Design
- **Live call:** the user plays the borrower by voice (Web Speech API) or typing. A side panel shows the draft, per-sentence verdict, rule and risk. "Inject violation" forces a bad draft.
- **Dashboard:** upload, filters, violation rates with Wilson intervals, call detail with highlighted evidence, reviewer actions.

## 4. System Architecture & Technical Approach
- **Formulation:** a call is a sequence of turns. Customer turns update a state machine (verified, third party, opted out, preferred time). Each agent sentence *s* gets `verdict_r(s, state, record, history, clock) ∈ {pass, violation, needs_review}` per active rule *r*; `allow(s)` iff every verdict is pass.
- **Risk:** `100×(1−Π(1−W_sev×conf))`; `needs_review` counts half; a critical violation gives at least 90.
- **Statistics:** Wilson 95% intervals (stable for small groups); seeded review sampling.
- **Structures:** linear-time regexes per sentence; SQLite WAL (ACID, one file, no extra service); bounded FIFO queue with a dedupe set; a branded `Approved` type as the only speech input.
- **Stack:** Node 22, strict TypeScript, Express, Zod, SQLite, WebSocket. One LLM adapter (OpenAI-compatible or offline mock); transcripts reach the judge only as JSON data.

## 5. Invariants, Concurrency & Edge Conditions
All tested, mostly with fast-check properties.
- **Speech needs `allow`:** a type test proves plain strings don't compile; an adversarial-agent property test re-checks every spoken sentence.
- **LLM error, timeout, invalid JSON or low-confidence pass never gives `pass`.**
- **No loan detail before verification;** a third-party signal removes verification.
- **Determinism:** same input, rule versions and mock give identical verdicts.
- **Idempotency:** `ON CONFLICT DO NOTHING` plus content hash (changed content returns 409); 20 concurrent resubmissions.
- **Injection:** instruction-like text disables the judge; tested with a deliberately gullible judge.
- **Edges:** 19:00 boundary, timezone offsets, crash recovery, bounded queue (503), failed verification.

## 6. Empirical Benchmarks & Performance Metrics
Laptop (i7-1255U, Windows, Node 22.14), client and server on one machine. **Offline mock judge unless stated.**
- **Synthetic set** (2,000 seeded calls; development set): 100% precision and recall per rule, 0% clean-call false positives. Optimistic: I wrote templates and rules.
- **Tricky set** (33 hand-written, out-of-sample, never tuned on): 20/33 exact matches, no strict false positives; recall on indirect threats 30%, implied waivers 25%. **Real LLM** (gpt-4.1-mini): 22/33, both 50%, one new false positive.
- **Engine:** p50 0.31 ms, p99 1.25 ms per call.
- **15 calls/s:** HTTP p50 2–4 ms, verdict p99 ≤ 14 ms.
- **150 calls/s (10×):** 135.6 rps with SQLite `FULL`, 150 with `NORMAL`; 0 errors, 0 duplicate verdicts.

## 7. Trade-Off Analysis & Scalability Limits
1. **Synchronous SQLite writes on one event loop** (fsync per commit): `FULL` falls ~10% short at 150/s. Fixes: `synchronous=NORMAL` (measured), batched inserts, `worker_threads`.
2. **Single process, single writer.** Fix: Postgres and a durable queue with stateless, horizontally scaled workers.
3. **LLM latency and cost.** A cue pre-filter limits judge calls; a real call took 1.2–1.4 s, so live mode needs streaming, caching and a timeout.
4. **Recall on meaning-based rules.** Fix: a stronger model or fine-tuned classifier fed by reviewer feedback.

## 8. AI Assistance Audit Log
Tools: Claude Code (model Claude Opus 5.5) for design, code, tests and docs. gpt-4.1-mini is used only at runtime as the optional judge. `docs/ai-audit-log.md` records 15 real mistakes with diagnosis and fix, for example:
- A regex ending in `\b` let `verdict: pass` past the injection guard; found by a property test with a gullible judge.
- `[].every()` is true for an empty list, so unapproved waivers passed; found in the sample run.
