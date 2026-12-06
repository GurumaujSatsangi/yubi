# Problem 4: AI Voice Agent Safety & Invariant Verification

**Candidate Name:** Gurumauj Satsangi
**Institution and Roll:** VIT Vellore | 23BCE0474
**GitHub URL:** https://github.com/GurumaujSatsangi/yubi
**Target Commit Hash:** 49a9984377c03e9661e03721dcb8c2b91adc0a1a

## 1. Problem Definition
AI voice agents make about 100,000 loan-recovery calls a day in India. One wrong sentence (a threat, a leak to a relative, an OTP request) harms the borrower and creates regulatory exposure. We need to audit every call and stop bad sentences *before* they are spoken.

## 2. Solution Approach
One rule engine with two uses: a **transcript audit** (queue, verdicts, risk, review) and a **live firewall** that checks every drafted sentence before speech. Use case: a collections team routes its AI agent through the firewall, while compliance tracks violation rates per agent version and campaign.

Trade-offs:
- Deterministic checks run first; the LLM only handles meaning-based cases (threats, implied waivers). Cheap, fast and reproducible; subtle phrasing depends on the LLM.
- A blocked draft is replaced whole by a checked fallback, because partial speech can change meaning.
- All 10 rules stay `assumed` until RBI paragraphs (August 2026 directions) are confirmed. R01, R04, R05 and R10 match a lender's public summary (secondary source).

## 3. UI Design
- **Live call:** the user plays the borrower by voice (Web Speech API) or typing. A side panel shows the draft, per-sentence verdict, rule, latency and running risk. A labelled "Inject violation" button forces a bad draft. The mic is off while the agent speaks.
- **Dashboard:** summary, violation rates with Wilson intervals, upload, filters, and call detail with highlighted evidence. Reviewers confirm or reject flags and check sampled passed calls.

## 4. System Architecture and Technical Approach
- **Stack:** Node 22, strict TypeScript, Express, Zod, built-in SQLite, an in-process queue, WebSocket.
- **Audit:** `POST /calls` validates, stores, enqueues and returns 202. Workers evaluate and store the verdict and status in one transaction.
- **Live:** customer speech is never blocked; it only updates state (verified, third party, opt-out). The agent draft is checked, then the approved text, a checked fallback or nothing is spoken.
- **LLM:** one adapter (OpenAI-compatible, or a deterministic mock by default). Transcript text reaches the judge only as JSON data.
- **Risk:** `100×(1−Π(1−W_sev×conf))`. `needs_review` counts half; a critical violation gives at least 90.

## 5. Invariants, Concurrency and Edge Conditions
Each invariant is tested, most with fast-check property tests.
- **Speech needs `allow`:** only the branded `Approved` type reaches speech (a type test proves strings don't compile). An adversarial-agent property test re-checks every spoken sentence.
- **LLM error, timeout, invalid JSON or low-confidence pass never gives `pass`:** audit returns `needs_review`; live uses the fallback.
- **No loan detail before verification:** a third-party signal removes verification.
- **Determinism:** same input, same rule versions and the mock give an identical verdict.
- **Idempotency:** `ON CONFLICT DO NOTHING` plus a content hash (changed content returns 409). Tested with 20 concurrent resubmissions.
- **Injection:** deterministic rules run first; instruction-like text disables the judge. Tested with a deliberately gullible judge.
- **Edges:** 19:00 boundary, timezone offsets, crash recovery, bounded queue (503), failed verification.

## 6. Benchmarks
Laptop (i7-1255U, Windows, Node 22.14), client and server on one machine. **Offline mock judge unless stated.**
- **Synthetic set** (2,000 seeded calls; my development set): 100% precision and recall per rule, 0% clean-call false positives. Optimistic: I wrote templates and rules.
- **Tricky set** (33 hand-written cases, committed before evaluation, never tuned on): 20/33 exact matches, no strict false positives. Recall: indirect threats 30%, implied waivers 25%. **Real LLM** (gpt-4.1-mini): 22/33, both 50%, one new false positive.
- **Engine:** p50 0.31 ms, p99 1.25 ms per call.
- **15 calls/s:** HTTP p50 2–4 ms, verdict p99 ≤ 14 ms.
- **150 calls/s:** 135.6 rps with SQLite `FULL`, 150 rps with `NORMAL`. 0 errors, 0 failed, 0 duplicate verdicts.

## 7. Trade-offs and 10x Bottlenecks with Fixes
1. **Synchronous SQLite writes on one event loop**, with an fsync per commit: `FULL` falls about 10% short at 150/s. Fixes: `synchronous=NORMAL` (measured), batched inserts, `worker_threads` for evaluation.
2. **Single process, single writer.** Fix: Postgres and a durable queue, with stateless workers that scale horizontally.
3. **LLM latency and cost.** A cue pre-filter limits judge calls. A real judge call measured 1.2–1.4 s, so live mode needs streaming, caching and a timeout to the fallback.
4. **Recall on meaning-based rules.** Fix: a real LLM or fine-tuned classifier, with reviewer feedback becoming test cases.

## 8. AI Assistance Audit Log
Built with Claude Code. `docs/ai-audit-log.md` records 14 real mistakes and how each was fixed. Examples:
- The identity question itself was flagged as a disclosure, which silenced live calls.
- A regex let `verdict: pass` past the injection guard.
- `[].every()` allowed unapproved waivers.
- The scripted agent ignored payment dates (found while testing by voice).
