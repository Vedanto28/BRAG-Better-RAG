# Phase 3C: experimental hybrid retrieval 2.0

## Scope and starting point

Started on `main` at `f5b04f7b25345dcd267f0e47580f7b2f5b00ae34` (PR #14 merge), after fetching origin and verifying ancestry. The working tree was clean. Work is isolated on `feat/rag-hybrid-retrieval-v2`.

The governed sources still contain 88 parents and prepare 120 experimental children. Historical knowledge, relevance fixtures, chunking thresholds, Phase 3A/B artifacts, database migrations, production retrieval defaults and embedding behavior are unchanged. No ingestion, database connection, deployment command or activation was executed.

## Repository audit findings

| Finding | Evidence / component | State and disposition |
| --- | --- | --- |
| Production and experimental corpora are disconnected | `rag.js` / `hybridRagService.js` consume legacy record IDs; `metadataCorpus.js` prepares parent-aware children | Confirmed. Keep the production entry point unchanged; provide an explicit experimental factory. |
| A label alone cannot validate a corpus | `metadataHash`, `contentHash`, manifest and options are separate inputs | Confirmed. Verify actual chunks, manifest, fingerprint, provenance, category and source. |
| Legacy embedding dimension fallback slices vectors | `embeddingService.js` | Confirmed. Experimental embedder rejects incompatible vectors; legacy behavior is unchanged. |
| Legacy keyword failure can discard successful vector results | `retrievalEngine.js` | Confirmed. Experimental lanes fail independently; legacy behavior remains available for rollback. |
| Orchestrator fallback can reconstruct a full diagnostic parent | `agentOrchestrator.js` maps inherited symptoms/causes/steps/hints into the deterministic fallback | Confirmed. Experimental injection uses selected text only; both legacy fallback call sites remain unchanged when injection is absent. |
| Test aggregate includes unsafe/live integration paths | Default `npm test` includes live RAG/provider tests and authentication/ownership database writes | Confirmed. Run the allowlisted offline runner instead. |
| Relevance judgments are targeted, not exhaustive | Original `metadataRelevance.json` has 25 target queries, two ambiguous queries and three reviewed no-relevant queries | Confirmed. Do not infer precision/recall/nDCG from these labels. |
| No equivalent Actions workflow existed | `.github` absent at preflight | Confirmed. Added a credential-free offline backend workflow. |
| Isolated pgvector runtime unavailable | Docker executable exists, but `docker info` cannot connect to Docker Desktop Linux engine; no explicit isolated DB configuration supplied | Blocked. SQL adapter and staging tested with an injected in-memory SQL client, not real PostgreSQL. |

Inspected all requested RAG, metadata, embedding, configuration, database connector/migration, offline-test and documentation modules. Traced retrieval consumers through `rag.js`, the orchestrator and internal MCP search serialization. `chatRouter.js` passes explicit credentials/history options and does not forward experimental injection. No MCP or authentication implementation was replaced.

## Checkpoint 3C.1: shared corpus and vector generation

`retrievalSnapshot.js` uses `loadMetadataCorpus()` as the authority. It recomputes the fingerprint from versions, effective options and sorted manifest identities/hashes; regenerates the manifest; validates every chunk's content and metadata hashes; validates parent-child integrity; and compares imported candidate snapshots against the authority. Missing, duplicate, extra or mixed-generation children are rejected. Consumers require a privately branded validated snapshot, rather than accepting arbitrary objects carrying a matching label.

A snapshot owns a deep-frozen clone, immutable canonical chunks, an ordered manifest, effective configuration, schema/chunking versions, a private ID lookup map, defensive parent/section lookup methods and one prebuilt lexical index. `createSnapshotLoader()` shares one preparation promise, including overlapping callers. Failed preparation is not cached. Retrieval does not rebuild the corpus or index on each query.

The current corpus identity is `c8d9a5732dcf8ddf0d3fb8dae9dd0461cdac15343de1b2e40a3683a29802d1cf`. This does **not** prove embedding compatibility. `experimentalEmbeddings.js` separately hashes the corpus identity and complete embedding specification:

```js
{
  model: 'gemini-embedding-001', dimensions: 768,
  request: { outputDimensionality: 768, trim: true, maxCharacters: 8000, taskType: null }
}
```

The request preserves existing trimming, 8,000-character truncation and absent task type. Arrays must have exactly 768 finite numeric values with a positive, finite squared norm. Native-dimensional responses are rejected, never sliced. Explicit injected request functions support tests; live SDK requests require an explicitly passed key and do not read environment credentials. The bounded, process-local cache includes exact input text and embedding compatibility identity, returns owned copies and never writes runtime vectors or secrets to disk. Numeric validation cannot independently prove a vector was semantically produced from the declared text; authorized preparation must use the matching embedder.

### Fail-closed isolated vector store

`experimentalVectorStore.js` does not import dotenv or the production database connector. Connection configuration must explicitly contain `authorizedNonProduction: true` and a PostgreSQL URL with explicit username/password, a positive port (default 5432), a loopback host and database name `brag_experimental` or `brag_experimental_<suffix>`. Local connection SSL is explicitly disabled, and missing credentials are rejected to avoid pg environment defaults. URL query overrides, fragments, remote hosts and implicit `DATABASE_URL` fallback are rejected. This local-only restriction is intentional; remote staging requires a separately reviewed allowlist design. A loopback address/name is a guardrail, not proof against an operator deliberately tunnelling a production database: operators must supply an actual disposable database.

`initialize({allowSchemaCreation:true})` is an explicit opt-in for creating **isolated** `brag_experimental.vector_generations` and `vector_chunks` tables. It is not called by ordinary retrieval or tests against a service. pgvector must already be provisioned by the isolated database operator. No production migration, extension, HNSW index or table is changed.

Generation ID is the embedding compatibility identity. The child primary key is **(generation_id, id)**, so configurations sharing child IDs cannot overwrite each other. Transactional staging validates all embeddings and all expected children before writes, uses an advisory generation lock, inserts without overwriting existing rows, verifies the complete persisted generation, and publishes `ready=true` only at commit. Repeating staging is idempotent. Invalid existing rows cause rejection/rollback, never automatic reconciliation or deletion. A dedicated Client owns each adapter; concurrent staging on that adapter is refused and search refuses while staging is active. Do not share that Client with unrelated SQL/transactions.

Before searching, full generation validation detects missing, extra, stale, duplicate, unready, wrong-dimension and mixed-generation rows. Candidate SQL restricts generation, corpus, embedding identity and the complete explicit eligible-ID set **before** similarity ordering and LIMIT. All values are parameterized. Returned text, category, source and hashes are validated again against the snapshot. Full row validation per query favors correctness over scalability; measuring and replacing it with an immutable publication attestation is future isolated work. The adapter has no deletion operation.

## Checkpoint 3C.2: lexical retrieval and filters

`lexicalRetrieval.js` implements corpus-aware BM25: `idf=ln(1+(N-df+0.5)/(df+0.5))`, `k1=1.2`, `b=0.75`. Only `metadata.searchable.section.text` contributes term frequency, document frequency or document length. Parent title and original keywords contribute a deliberately bounded context bonus (at most 0.2), only after a section-local BM25 match. Inherited parent symptoms, causes, investigation fields and fixes are never flattened into the lexical index.

Tokenizer behavior:

- Lowercase matching, a small explicit English stop list and unique query terms. Repeating a query term does not inflate its score.
- Preserve complete dotted/hyphenated/underscored identifiers and calls, plus component tokens. Preserve numbers and short technical tokens such as `ci`, `4` and `5`.
- Codes (`40P01`, `EADDRINUSE`, `ECONNRESET`, `JWT`), APIs (`jwt.verify`, `client.release()`), files (`package.json`), `pg_stat_activity`, `Access-Control-Allow-Origin` and phrases (`HTTP 401`, `npm ci`, `Express 4/5`) remain searchable.
- A separate bounded local exact-identifier feature contributes at most 2. Parent-only keyword suffixes cannot create a section match. Tie-breaking uses chunk ID.

Scores and exact matches are returned in inspectable lexical features. The initial weights are experimental defaults, not tuned using held-out results. There is no stemming, synonym expansion, guessed technology aliasing or automatic query-derived hard filtering.

The Phase 3B pure filter contract is reused unchanged: AND across fields, OR within lists; exact mode by default; optional normalized NFKC/case/whitespace matching for descriptive fields; IDs and corpus identity always exact. Missing applicability is unknown and excluded by default, with explicit inclusion available. Unknown and mismatched chunks are separately counted. Unknown-included candidates receive no confirmed-applicability rerank credit. Opaque version labels are not parsed as semver. Actual publisher/protocol/technology labels are not treated as interchangeable. Both lanes receive exactly the same eligible IDs, and a no-match filter never broadens.

## Checkpoint 3C.3: candidates, fusion and selection

`createExperimentalRetriever()` is an explicit factory. No environment variable, production route or default selects it. Defaults: vector candidates 12, lexical candidates 12, rerank candidates 24, final results 3, vector threshold 0.55. Limits are independently configurable and bounded. Telemetry preserves each original validated lane ranking, fused ranking, rerank features, suppressed duplicates and final selection. The snapshot and embedding identities are checked independently; fallback never imports legacy candidates.

Weighted RRF defaults are `k=60`, vector weight 1.2 and lexical weight 1.0, separately configurable on factory construction. Each lane is validated and deduplicated before assigning ranks. Contribution is `weight/(k+rank)`. A zero-weight lane contributes no candidates. Raw BM25 and cosine values are never summed. Candidates with mismatched hashes or identities are rejected rather than fused.

The optional deterministic reranker normalizes this weighted sum of bounded [0,1] features:

| Feature | Default weight | Definition |
| --- | --- | --- |
| RRF order | 0.55 | `1/(fusedRank+1)` with zero-based rank |
| Exact identifiers | 0.20 | Fraction of query identifiers present in section-local text |
| Local query coverage | 0.15 | Fraction of unique technical query tokens present locally |
| Title coverage | 0.05 | Fraction present in the explicit parent title |
| Applicability | 0.05 | Explicit filter compatibility, excluding unknown-included candidates; zero with no filters |

Weights are independently configurable for ablation. These are ordering signals, never diagnostic certainty or confidence percentages. No external reranker, LLM or query rewriting is used. Disabling reranking preserves RRF order.

Selection suppresses duplicate IDs and identical content hashes. Near-duplicate suppression is restricted to the **same parent and logical section**, at least 20 unique tokens and Jaccard >=0.95. Shared terminology across different parents is insufficient. Diversity is soft: subtract `0.08*n/(1+n)` for already-selected children of the same parent. Complementary sections can both survive. Selection never adds a parent or sibling; context expansion is Phase 3D.

### Independent failure behavior

| Situation | Canonical result |
| --- | --- |
| Both lanes succeed with matches | `success`, `hybrid` |
| One successful lane has matches, other succeeds empty or is intentionally disabled | `success`, `vector` or `keyword` |
| One lane fails and the other returns matches | `degraded`, surviving method, safe lane-specific fallback reason |
| Both successful lanes return no matches | `empty`, `none`, null failure reason |
| One fails and the other is empty / both fail | `degraded`, `none`, safe failure reasons |
| Empty or stop-only query | `empty`, `empty_query` |
| Non-string or oversized query | `degraded`, `invalid_query` |
| Explicit filters have no eligible records | `empty`, `no_eligible_chunks` |
| Invalid corpus / embedding identity | No candidates, `degraded`, identity-specific reason |
| Cancellation / timeout | `degraded`, safe cancellation/timeout reason; an independently completed lane can survive its peer's timeout |

Lane deadline defaults to 1,000ms, total query deadline to 2,000ms, maximum configurable 10 seconds. Abort signals are forwarded. Timers and listeners are cleaned up; late promises cannot publish results. PostgreSQL has a 2-second statement and 2.5-second client query bound. The locked Gemini SDK does not expose cancellation on this request path; an underlying request may finish after the caller deadline, but its result is discarded. Timers cannot preempt synchronous CPU work; the 4,000-character query bound and fixed snapshot constrain it, with a final deadline check. Worker isolation would be needed for strict CPU preemption.

All original canonical response fields remain: `chunks`, `generalContext`, `debuggingContext`, `retrievalMethod`, match counts, `status` and `fallbackReason`. Chunks retain ID, actual text, category, source and metadata; additive telemetry is under `telemetry` and `experimental:true`. Parent `metadata.id` semantics remain unchanged.

### Orchestrator boundary

`experimentalAgentHarness.js` requires explicit retriever and generator functions. It passes no shared chat history and refuses repository/MCP investigation routes before tool discovery. This is a local **knowledge-mode** integration seam, not production activation. Tool-enabled integration is deferred to Phase 3D. Existing production modes, authentication and MCP code are unchanged.

Integration tests capture the actual system prompt containing the pg-001 investigation child (including `pg_stat_activity`) and general embeddings knowledge. They verify no full-parent fix is injected, no `undefined: undefined` appears, and generation failure falls back to selected section text labelled curated guidance, not observed repository evidence. Broad prompt truncation, per-source citations, tool-evidence reconciliation and context-budget allocation remain Phase 3D work. The pre-existing prompt's diagnostic confidence instructions are not used to label retrieval scores and have not been redesigned here.

## Checkpoint 3C.4: evaluation and actual results

The original 30 fixtures and historical benchmarks are unchanged. `retrievalEvaluationPartitions.json` fixes 13 development, 12 held-out, two ambiguous and three no-relevant queries. Related parent/sibling and Docker topics stay together; validation rejects shared-parent or declared topic leakage between tuning and held-out splits. Broad concept overlap remains in this small corpus. Configurations were fixed before evaluation and were not retuned after seeing held-out outcomes.

Machine-readable results, per-query lane rankings/features, final rankings, metrics, configuration, timing and regression rationale: [phase-3c-evaluation.json](phase-3c-evaluation.json). Reproduce offline from `backend`: `npm run eval:retrieval`. This overwrites only the new Phase 3C artifact, never historical files.

Parent ranking deduplicates child parent IDs while preserving order. Artifacts report both first-K-returned-chunk and first-K-unique-parent definitions; these must not be mixed. Legacy requests depth 3, lexical comparison depth 5; legacy Hit@5 is unavailable. `commonDepth3Summary` restricts both systems to the first three chunks for comparable MRR. Known-target hit metrics do not establish exhaustive relevance. Precision, recall, candidate recall and nDCG are null, with the reason recorded. Candidate **target coverage** separately describes the finite reviewed targets, not semantic recall. Section Hit@3 applies only to the 12 reviewed logical-section labels; legacy section metrics are unavailable. Context size counts returned text characters before the orchestrator budget/labels.

### Comparable held-out results (12 targeted queries)

| Configuration | Hit@1 | Hit@3, first 3 chunks | MRR within first 3 chunks |
| --- | ---: | ---: | ---: |
| A: unmodified legacy keyword | 0.8333 | 0.9167 | 0.8750 |
| B: experimental lexical | 0.9167 | 0.9167 | 0.9167 |
| Lexical-only rerank proxy | 0.9167 | 0.9167 | 0.9167 |
| Lexical-only rerank + diversity proxy | 0.9167 | 1.0000 | 0.9444 |

All four have development MRR@3=1.0 (13 queries). B has first-five-chunk Hit@5=1.0 and first-three-unique-parent Hit=1.0; those are **different** budgets from the first-three-chunk metric. B section Hit@3 is 7/7 development and 4/5 held-out. At requested depth five, B mean duplicate-parent fraction is 0.2944 held-out, versus 0.2611 for the lexical rerank/diversity proxy. These are not production-quality or semantic hybrid claims.

The fixed A/B workload has one known-target MRR regression: `meta-04`, “Redis cache stampede.” Legacy returns redis-002 first. Experimental returns Redis connection evidence, CI-cache knowledge and another connection child before stampede evidence (fourth chunk, third unique parent). The section-local feature covers 1/3 query tokens in these competing chunks; Redis connection evidence BM25 5.31 exceeds stampede evidence 4.91. “Stampede” exists in parent title/keywords, whose contribution is intentionally bounded rather than copied into every sibling. The artifact records the actual rankings/features. This requires development-set investigation and fuller labels, not tuning on the held-out result.

Both A and B retrieve nothing for banana/telescope and Oslo weather, but return software knowledge for the football-match query: false retrieval rate **1/3**. The common word “match” is searchable in the software corpus. A calibrated abstention policy remains open; no post-hoc threshold was added to make this set pass.

### Ablations

| Lexical-only comparison | Development MRR@3 | Held-out MRR@3 | Interpretation |
| --- | ---: | ---: | --- |
| Remove lexical exact-identifier bonus | 1.0000 | 0.9167 | No target-MRR change in this small set; rankings/content selection can differ |
| Remove bounded parent-context bonus | 1.0000 | 0.9167 | No target-MRR change |
| Reranker without RRF-order feature | 0.9615 | 0.9583 | Development regression and held-out gain; no retuning performed |
| Reranker without exact, local coverage or title feature (separate runs) | 1.0000 | 0.9167 | No aggregate target-MRR change; per-query rankings retained |
| Reranker without applicability feature | 1.0000 | 0.9167 | Feature inactive without explicit filters; not evidence it is unnecessary |
| Diversity off versus on | 1.0000 | 0.9167 versus 0.9444 | Soft selection changes first-three-chunk coverage; complementary siblings still allowed |

C vector-only, D hybrid RRF, E hybrid rerank and F hybrid rerank/diversity are **blocked for real retrieval-quality evaluation**. Their structural behavior is tested using fixture embeddings/candidates only. No mocked hybrid quality scores are presented. Alternative vector thresholds, fusion weights and meaningful real-hybrid feature ablations await isolated embedding preparation. The artifact marks these configurations blocked, not successful.

### Performance measurements

Measured on Windows 10.0.26300, Node v24.4.1, Intel i5-1135G7 @2.40GHz, eight logical CPUs, approximately 16.9GB RAM. Five fresh preparations/first queries; each configuration runs all 30 queries five times after an unmeasured warm-up (150 measured queries). Preparation/index construction is outside warm timers. No DB or embedding network time is included.

| Measurement | Samples | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| Corpus load/validation/snapshot including lexical index | 5 | 388.826 | 453.660 |
| Lexical index construction alone | 5 | 5.425 | 7.677 |
| Fresh snapshot's first query, preparation excluded | 5 | 2.244 | 4.030 |
| A warm legacy, depth 3 | 150 | 2.027 | 4.289 |
| B warm lexical engine, depth 5 | 150 | 3.425 | 7.495 |
| B filtering | 150 | 0.0049 | 0.0247 |
| B lexical lane (includes candidate validation) | 150 | 1.791 | 5.438 |
| B fusion | 150 | 0.760 | 1.649 |
| B rerank stage (disabled-order path still computes diagnostic features) | 150 | 0.406 | 0.971 |
| B duplicate suppression/selection | 150 | 0.0176 | 0.0571 |
| ID map lookup | 100 | 0.0001 | 0.0002 |
| Real vector query | 0 | unavailable | unavailable |

These are local absolute measurements, **not a speed improvement claim**. Final depths and validation work differ between A/B; process order, JIT, GC, machine load and timer resolution affect results. Configurations are sequential, not randomized. Five-sample p95 is the maximum observation. Index lookup is near timer resolution. All configurations and per-query times are retained in the artifact; no unavailable service latency was fabricated.

## Verification and safety

From `backend`, `npm run validate:knowledge` passes: 23 backend + 21 debugging + 44 general/project records, 88 unique IDs.

`npm run test:offline` is the documented aggregate command. It uses a sanitized child environment and preloaded guard blocking network, DNS, dotenv credential loading and live provider calls. Existing governance/contract/chunking/metadata suites: **76 passing**. New corpus/lexical/hybrid/orchestrator/evaluation suites: **35 passing**. Existing mocked provider/security groups pass; existing reliability suite: **61 passing**. `npm run test:retrieval` runs just the new guarded suites. No dependencies were added or upgraded; package-lock is unchanged.

Coverage includes fingerprint/hash rejection, embedding compatibility, dimensionality and norm, complete/idempotent/generation-isolated staging, SQL eligibility before LIMIT, section isolation, identifier tokenization, BM25/ties, filter parity, candidate limits, duplicate handling, bounded ranking features, diversity/complementary siblings, symmetric lane failures, empty/invalid inputs, deadlines/cancellation, safe reasons, canonical prompt integration, legacy contract tests and evaluation definitions/leakage checks. SQL assertions and fake client state do not substitute for a PostgreSQL execution test.

The added Actions workflow uses the locked backend dependencies, Node 24.4.1, knowledge validation and the offline aggregate, with no service credentials. GitHub-hosted CI results must be checked separately after pushing; local success is not a hosted CI result. Vercel deployment checks are separate and are not a retrieval-quality test.

`npm test`, live Gemini/provider quality tests and database-writing ownership/integration tests were not run. No production keys, database strings or user records were inspected or printed. Docker daemon absence blocks a real local pgvector smoke test; no container/image was installed or started. No migration, ingestion, activation, data deletion or manual redeployment occurred.

## Coordinated activation and rollback specification (not executed)

1. After Phase 3D review and explicit isolated-service authorization, prepare and validate a complete immutable snapshot using the authoritative sources/configuration.
2. Prepare embeddings with the exact recorded specification; stage a generation in the isolated store. A partial or unready generation must remain unavailable.
3. Verify every expected row, hash, source, category, dimension and identity; reject missing/extra/stale rows. Reconciliation is a separate explicitly authorized operation, never automatic deletion.
4. Build the lexical index from that same snapshot; attest corpus and embedding identities for both lanes.
5. Run real vector/lexical/hybrid evaluation, filter, fallback, cancellation and context smoke tests. Resolve the held-out lexical regression and false retrieval policy through new development data and fresh evaluation.
6. Verify canonical context compatibility, per-child citations, curated-versus-observed evidence separation and MCP/tool-mode behavior in Phase 3D.
7. Publish a fully prepared retrieval bundle atomically. Each request captures one immutable bundle reference; it must never read a vector lane from one generation and lexical lane from another. Keep old bundles for in-flight requests until completion.
8. Across process restarts, load the explicit published generation descriptor and revalidate readiness and manifest before accepting experimental requests. Failed preparation/readiness keeps the legacy bundle selected; never combine individual lanes across generations.
9. Switch both lanes together only after separate authorization. Monitor safe failure reasons, corpus identities, latency, no-result/abstention behavior and relevance.
10. Roll back the **entire bundle** to retained legacy retrieval. Retain legacy rows and sources. Do not delete or reconcile production rows as part of activation or rollback.

No production publication/bundle switch is implemented in this milestone. The experimental factory is disabled by default because it is never imported by `rag.js`. Real PostgreSQL execution, real embedding generation, semantic hybrid evaluation, tool-mode context integration, calibrated abstention and production activation remain blocked or deferred. Recommended Phase 3D: build evidence-aware context selection/citations and budget allocation around this immutable retrieval contract, then validate isolated services before proposing activation.

## Changed-file map

- Corpus / embeddings / staging: `backend/src/rag/retrievalSnapshot.js`, `experimentalEmbeddings.js`, `experimentalVectorStore.js`.
- Lexical / fusion / orchestration: `lexicalRetrieval.js`, `experimentalRanking.js`, `experimentalRetrieval.js`, `experimentalAgentHarness.js`; narrowly guarded changes in `backend/src/services/agentOrchestrator.js`.
- Evaluation: `retrievalEvaluation.js`, `evaluateExperimentalRetrieval.js`, new `backend/test/fixtures/retrievalEvaluationPartitions.json`, this document and new Phase 3C JSON artifact.
- Tests: `testRetrievalCorpus.js`, `testLexicalRetrieval.js`, `testExperimentalHybrid.js`, `testExperimentalOrchestrator.js`, `testRetrievalEvaluation.js`, injected fake-SQL fixtures in `test/helpers/experimentalFixtures.js`.
- Commands/CI: `backend/package.json`, `backend/test/runOfflineTests.js`, `.github/workflows/offline-regression.yml`.

Historical artifacts and the original 30-query fixture are preserved.
