# Corpus quality and coverage review

Reviewed 2026-12-08 against BRAG commit `1f2fe1926409669e1a516d2f10701512669d87e3`. The repository-wide collision search found the four collided IDs only in the source files. Stable backend diagnostic IDs remain unchanged for existing retrieval tests.

| Source | Before | After |
| --- | ---: | ---: |
| backendKnowledgeBase | 19 | 23 |
| debuggingKnowledgeBase | 24 | 21 |
| knowledgeBase | 42 | 44 |
| Total | 85 | 88 |
| Globally unique IDs | 81 | 88 |

Before: no source references or verification dates; 24 compact diagnostic records lacked titles, evidence and fixes. Nine BRAG records described an earlier architecture, including false persistence and vector limitations. Vite's production bundler claim and hard-coded provider priority were version-sensitive. Technical fixes included unsafe certificate-verification advice, indiscriminate process termination, a fixed cache-lock recipe, and an implication that exit 137 alone proves OOM.

ID collision resolution preserves backend `node-001`, `async-001`, and `async-002`, and debugging `cors-001`. General definitions become `general:node-001` and `general:cors-001`; missing-await knowledge becomes `debugging:async-002`. JWT verification (`auth-001` into `auth-005`), pool exhaustion (`db-003` into `pg-001`), and unhandled rejections (debugging `async-001` into backend `async-001`) were consolidated with complementary symptoms, causes, steps and search hints retained. Other overlapping entries remain distinct: CORS origin mismatch, credentials and preflight have different evidence; connection refusal, timeout and initialization are not interchangeable.

No exact duplicate full records were found. Near-duplicate token-set detection at Jaccard >= 0.65 reports review warnings; it is not semantic equivalence or a deletion rule. The consolidated corpus produces no warnings at that threshold. Manual review found the three semantic overlaps above despite their different wording.

## Domain review

| Domain | Existing coverage and actual gap | Decision |
| --- | --- | --- |
| JavaScript / Node internals | Event-loop blocking, heap retention, port binding; limited stream backpressure | Retain detailed diagnostics; backpressure remains a future gap |
| Express / backend | Parser limits, middleware order, async errors | Clarify Express 4 versus 5 promise handling |
| Async / concurrency | Rejections, missing await, lost updates | Consolidate rejection duplication; preserve missing-await distinction |
| HTTP / DNS / CORS | Resets, TLS/DNS, origin, preflight, credentials | Correct TLS guidance and preserve distinct CORS failures |
| Auth / OAuth / sessions | JWT signatures, expiry and authorization; OAuth redirect diagnostics sparse | Update BRAG session/ownership knowledge; OAuth diagnostics remain a gap |
| SQL / PostgreSQL | Pool exhaustion, deadlocks, TLS | Correct lock explanation and transaction retry guidance |
| MongoDB / Redis | Buffering, connection failures, stampede | Preserve; distinguish jitter from probabilistic refresh |
| Indexes / transactions | Locking and pool diagnostics; query-plan depth sparse | Keep evidence-led index guidance; plan analysis remains a gap |
| REST / integrations | Large bodies and duplicate side effects | Remove fixed-duration lock as a universal recipe |
| Git / GitHub / CI | Previously no practical CI diagnostic | Add cache/lockfile/runtime drift investigation |
| Docker / deployment | Memory and host resolution | Clarify SIGKILL versus confirmed OOM and remove universal heap percentage |
| React / Vite | Previously introductory definitions only | Add Effect races and deployed asset failures |
| Logging / performance | CPU and heap inspection; distributed trace correlation sparse | Retain; dedicated trace correlation remains a gap |
| LLM / embeddings / vector | Introductory definitions and BRAG implementation | Add concrete empty-vector investigation; correct token accounting |
| RAG / retrieval failures | Contract repaired in Phase 1A; no operational diagnostic entry | Add status/fallback and dimension/index checks |
| MCP / agents | Adapters and orchestration exist | Ground capability descriptions in source; explicit live-verification limits |

Four new diagnostics address observed coverage gaps; two new BRAG records describe persistence/ownership and evaluation limits. The introductory AI/ML definitions remain useful for conceptual questions but are lower priority than incident diagnostics; they were not multiplied for record counts.

## Provenance and limitations

References include Node.js event-loop/errors/process/TLS documentation, Express error handling, IETF JWT/HTTP/JSON standards, PostgreSQL locking and node-postgres pooling, Mongoose connections, Redis keyspace, Docker runtime documentation, React Effects, Vite troubleshooting, GitHub caching, Google token/embedding documentation, pgvector and MCP architecture. Individual records retain the relevant URL or repository path, section, scope and date. These are source-based summaries, not exhaustive production recipes or live tests. Several broad legacy definitions and cross-product failures still warrant deeper specialist review; schema validation cannot certify technical truth or source entailment.

BRAG source records distinguish deterministic fixture coverage from implemented integration paths and unverified provider availability. Historical evaluation does not establish rigorous hallucination rates or rank-five quality. Model names and quotas remain runtime configuration rather than permanent capability promises. Graph RAG remains unimplemented.

Validation rejects malformed input, duplicate IDs, required-field/type failures, missing provenance, bad URLs/dates and selected stale BRAG assertions. The stale-claim rule is a regression guard, not a natural-language fact checker. Source URLs are syntactically checked offline; future contribution reviews must check accessibility and claim support. Live Neon contents and retrieval quality remain unverified; no ingestion, migration or production record changes occurred.
