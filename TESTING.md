# Testing

## Running the suites

The offline suite needs nothing but Node 22.13 or newer: it runs the worker in the test process, on Node's own SQLite, with Gemini and Canvas faked.

```bash
npm run test:offline                                             # 31 checks, a few seconds
```

The other three talk to a running worker over HTTP and use the throwaway key `devkey-local-test-0001`. They need no Cloudflare account.

```bash
npx wrangler d1 execute graph-vader --local --file schema.sql   # once
bash test/dev.sh                                                 # worker on :8798, in its own terminal
node test/smoke.mjs                                              # 23 end-to-end checks
node test/stress.mjs                                             # 15 scale, protocol and safety checks
node test/regress.mjs                                            # 24 data-integrity regression checks
```

Optional arguments: `node test/smoke.mjs [baseUrl] [urlKey] [--gemini <pdfUrl>]`. Without a Gemini key the Gemini step checks that the job fails cleanly and stays retryable. `bash test/fresh.sh` resets the local database and restarts the server. `stress.mjs` writes `test/stress-result.txt` (git-ignored).

- **offline**: what the worker does with real-world mess: an answer key that meets its question paper, question 1 of two exams, a model that reuses another paper's keys, answers that disagree, cut-off Gemini output, new files found at night, full notes, hidden answers, protocol versions.
- **smoke**: auth, MCP handshake, 12 tools, pushing two sample lectures, idempotent re-push, retrieval accuracy on three questions, amend and version history, a second assistant reading the amended data, job queue, brief, approvals and skip, dashboard API. Sample data is in `test/fixtures/`.
- **regress**: data-integrity regressions on synthetic data: a reused key never moves an answer to the wrong question; contradictory numbers, signs and dates are kept and flagged while paraphrases are not; concurrent pushes and amends never lose a version (amends use a version check and fail with a retryable "version conflict"); answers only appear with an explicit `reveal: true`; status-only amends are not conflicts; `get_nodes` shows warden review flags; revised sources can be re-indexed; replayed pushes don't inflate counts.
- **stress**: JSON-RPC edge cases (batches, notifications, malformed input), hostile keys and queries (SQL-looking text, FTS operators), 25 parallel overlapping pushes, and a synthetic 1,500-node graph import with query latency and export size.

## Results

### Local suites

- offline 31/31, smoke 23/23, stress 15/15, regress 24/24.
- A 1,481-node graphify import runs in about 1.6 s.
- Query latency on a 1.5k-node graph: p50 19 ms, p90 29 ms.
- 25 parallel pushes with overlapping keys produce no duplicate nodes.
- Hostile input (SQL-looking text, FTS operators, invalid keys) is stored as data or rejected, never executed.

(Numbers vary by machine; the synthetic graph in the shipped stress test imports a little slower than those measured on a real graphify file.)

### Retrieval benchmark on real course material

Two university courses, 23 questions for course A and 14 to 17 for course B. Answerers were Claude Sonnet; judges were blind Claude judges with shuffled arms. Scores are correct answers out of the question count.

| Run | Course A | Course B | tokens/question |
|---|---|---|---|
| v1 hub (light push) | 14/23 | 7/14 | ~430-614 |
| v1 graphify-only context | 13/23 | 10/14 | ~1,100-1,500 |
| v3 hub (detailed push) | 18/23 | 8/14 | ~430-614 |
| v4 (+statuses, left-off notes) | 19/23 | 9/14 | ~477-625 |
| v5 (+source freshness) | 19/23 | 9/14 | ~509-677 |
| LMS connector only, no hub | 17/23 | 10-11/17 | ~1,482-5,150 |

Takeaway: the hub matches or beats reading the LMS directly at roughly 3-10x fewer tokens per question. The remaining misses were mostly answerer-side, or files that were missing from the graph.

### Conversational replay

A real 20-turn study chat was replayed with a tutor that could only use the hub, and compared with the original chat, which read the files directly. A blind Opus judge scored each turn: 8 wins each, 4 ties. Totals: correct 40 vs 39, rule-following 38 vs 24, continuity 31 vs 32, usefulness 34 vs 35 (hub tutor vs original). The hub tutor read about 2,958 hub tokens across the 20 turns; the original chat re-read files each turn, an estimated 50-150k tokens per turn.

### Lessons from live use

- Canvas rejects requests without a `User-Agent` header, and Workers' `fetch` does not send one by default, so the worker sets it.
- The free plan's subrequest cap (about 50 per invocation) required running one job per invocation through the `SELF` service binding.
- Gemini free-tier 429 errors are retried automatically, a second key lane (`WARDEN_GEMINI_KEY`) absorbs backlog, and after 4 failures a file escalates to a Claude job for the user to approve.
