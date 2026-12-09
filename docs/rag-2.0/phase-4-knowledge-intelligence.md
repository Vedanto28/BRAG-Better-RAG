# Phase 4: knowledge intelligence and local answering

The subsequent backend expansion supersedes the historical counts in this report: see [backend expansion results](phase-4-backend-expansion.md) for 264 parents, 296 chunks, 200 answers and 776 question phrasings, and for current evaluation limitations.

## Knowledge expansion checkpoint

Two agent-reviewed authoring batches add 10 React and 10 JavaScript parents, each with a governed answer and three alternative questions. The current validated release contains 234 parents (44 inherited diagnostic and 190 general), 266 chunks, 170 answers and 656 question phrasings. The additions use 20 separately recorded official React and MDN source reviews; independent human factual and licensing review remains pending. Existing three legacy data files are unchanged. Source-span and manifest validation passes, and the configured duplicate check reports no exact or near pairs. The requested current-pass target of 50 added parents and 200 added phrasings remains unmet by 30 parents and 120 phrasings. The earlier measurements below are historical and must not be presented as results for this new release identity.

## Recovery work in progress

The corrected-identity baseline is preserved separately in [phase-4-corrected-baseline.json](phase-4-corrected-baseline.json). It reproduces 42/272 routine acceptances and 2/20 prospective acceptances, with no independent factual adjudication. The QA source-span contract now supports individual indexed diagnostic field strings with hash and bounds validation; a fixture demonstrates reconstruction as a curated hypothesis. This is infrastructure support, not yet a released set of diagnostic QA records or a claim of completed diagnostic coverage.

The expanded chunk source path now resolves to `knowledge-v2/domains/<domain>.json` and is checked against the release manifest. This changes the experimental corpus and release identities: earlier evaluation artifacts below describe the previous generation and are preserved as historical baselines, not measurements of the corrected identity. With explicit server authorization, an insufficient general-knowledge request can use the same tool-free synthesis path; accepted local answers remain zero-call, and ambiguous requests continue to abstain. The broader coverage, structured diagnostic answers, multi-record composition and independently reviewed answer-quality goals remain unfinished.

## Review verdict

Implementation and an initial curated release are ready for review. **Phase 4 coverage and answer-acceptance goals are NOT complete. Production rollout remains NO-GO.** No production activation, ingestion, migration, reconciliation, deployment, embedding generation or Graph RAG was performed.

Started from `c8217b2ffe90e8bae4908ea1c9301d337d34f00d` (PR #17 merge), verified against `origin/main`, on `feat/rag-knowledge-intelligence`. The working tree was clean before implementation. Existing local environment values, dependency locks, original knowledge files and historical Phase 3 artifacts are preserved.

## Corpus audit and actual coverage

| Measure | Before | This release |
| --- | ---: | ---: |
| Governed parent records | 88 | 214 |
| Experimental chunks | 120 | 246 |
| New parent records | 0 | 126 |
| Governed answer entries | 0 | 150 |
| Canonical questions plus authored variations | 0 | 576 |
| New source reviews | 0 | 42 |
| Quarantined acquisition attempts | 0 | 4 |

The original 44 diagnostic and 44 general parents retain their exact file hashes, IDs and 120-chunk baseline. All 126 additions are general knowledge, including explanations of troubleshooting techniques; they do not establish observed defects. There are 126 new-parent answer entries and 24 answers referencing existing general parents. The other 64 legacy parents have no new answer entry. Knowledge is stored once; answers reference parent content spans rather than copying facts.

Each domain below has **six new parents**: JavaScript/TypeScript, Node/Express, React/frontend, Python/FastAPI, PostgreSQL/SQL, MongoDB/Redis, HTTP/REST, authentication/security, Docker/containers, Git/GitHub, Linux/terminal, networking/DNS, cloud/deployment, architecture/patterns, testing/debugging, generative AI, RAG/vectors, agents/MCP, LangChain/LangGraph, performance/concurrency and BRAG project knowledge. The 88 inherited parents are reported separately, without inventing new domain assignments. Machine-readable counts are in [phase-4-stats.json](phase-4-stats.json).

The planning targets of 1,540 parents and 5,000 phrasings are missed by **1,326 parents and 4,424 phrasings**. Six records per domain establish a narrow initial slice, not comprehensive domain coverage. There are no filler records or synthetic stress-test records counted as knowledge. Missing areas include broad framework/version coverage, detailed implementations, reviewed code examples and compound-question answers.

## Source acquisition, reuse and governance

`backend/src/data/knowledge-v2/sources.json` records 40 official external references and two BRAG source files pinned to the starting commit. Sources include MDN, TypeScript, Node, Express, React, Python, FastAPI, PostgreSQL, MongoDB, Redis, OWASP, Docker, Git, Linux man-pages, Render, Vercel, Azure, provider documentation, pgvector, Elastic, MCP and LangChain. Specific URLs, sections, applicability, review dates, acquisition limitations and reuse policies are recorded. Four failed/empty acquisition attempts are quarantined; replacement references were inspected separately.

Summaries are original concise factual prose, not bulk copies of documentation or code. Public accessibility is not a blanket redistribution licence. Source-specific reuse notes must be reviewed before expansion or redistribution. Existing legacy answers inherit prior governance rather than claiming a new verification. Review is agent-assisted source inspection; **independent human factual and licence review is pending**. Dates describe source review, not a guarantee of future freshness.

The release manifest pins byte hashes of every domain, answer and source file. Release JSON uses LF checkout rules. Original legacy JSON hashes pin the committed LF representation, normalizing Windows CRLF during verification without modifying the files. Loading rejects traversal, paths outside the release, modified files, duplicate IDs, missing provenance, invalid dates/types, unsafe content, orphan answer references, stale span hashes, malformed offsets and broken related-question links. A new record needs at least one answer reference. Source/QA/policy changes invalidate the local release identity separately from the chunk corpus identity.

Exact and cross-domain near-duplicate review currently finds zero duplicates and zero canonical-answer conflicts. Near-duplicate token Jaccard threshold is 0.65: lossless shared-token blocking and a set-size upper bound reduced actual comparisons to 8,102 of 22,791 pairs. Diagnostic comparison uses complete rendered diagnostic fields. This is a text-overlap check, not proof of semantic uniqueness or factual consistency.

Authoring procedure: edit governed records and source reviews, explicitly review affected answer spans and content hashes, validate the structures, calculate SHA-256 hashes for changed release files, and update the manifest deliberately. The loader never silently repairs provenance or span hashes. Run `npm run validate:release` before committing. Do not rewrite the pinned legacy files to update the expanded release.

## Architecture and answer contract

`knowledgeRelease.js` loads a privately branded, owned, deeply frozen release using the existing structure-aware chunker, additive metadata and validated retrieval snapshot. It reuses the existing lexical index and section-local projections. The corpus remains 768-dimension-compatible but has **no prepared vector generation**. `vectorGeneration` and local `embeddingIdentity` are null; local lexical answers never pretend to have vector readiness.

`questionAnswerIndex.js` indexes canonical questions, normalized questions, reviewed variations and bounded anchors with BM25. Searchable QA projections are not returned as canonical evidence chunks. Selected answers resolve to actual eligible canonical chunks and preserve exact source spans. Phase 3 metadata filters apply before answer selection; missing applicability does not silently broaden an explicit filter.

Answer entries contain an ID, canonical question, variations, intent/supported intents, technologies, explicit version scope, anchors, related questions, answer version, review metadata and content references `{parentRecordId, field, start, end, contentHash}`. Detailed/code references are separate optional capabilities. Current references support general `content` spans; structured legacy diagnostic answer authoring is a future extension.

`questionAnalyzer.js` determines technology, literal versions, technical identifiers, intent, detail/code requirements, ambiguity, compound requests and current/repository evidence needs. `answerSufficiency.js` checks all requested parts independently of ranking score. Exact matching still requires compatible intent, applicability, reviewed completeness and no conflicts. Non-exact matches need substantive vocabulary coverage and actual answer-topic evidence. Unsupported versions, code requests, detail requests and conjunctions cannot be answered merely because a candidate ranks first. No arbitrary confidence percentage is emitted.

`answerRenderer.js` extracts supported prose with request-local `[R1]` citations. Definitions/concepts use prose; comparisons add sources; implementation/configuration add source-backed guidance; troubleshooting explicitly says curated guidance is not an observed repository defect. Templates do not invent code or missing facts. Insufficient, ambiguous, conflicting, current-information, external-evidence and synthesis decisions have distinct responses.

`localAnswerEngine.js` owns the release and QA index. It resolves selection before any provider import, embedding, runtime vector publication, MCP discovery, tool execution or documentation call. Counters report aggregate controlled categories rather than raw questions/history. Optional bounded cache keys include release identity, hashed normalized question, intent, filters and detail; cache defaults off. Citations and request IDs are reconstructed per request, including cache hits and overlapping requests.

## Integration, escalation and persistence

`configuredAgent.js` requires both server flags `BRAG_LOCAL_ANSWERS_ENABLED=true` and `BRAG_LOCAL_RELEASE_AUTHORIZED=true`; request options cannot authorize a release. Both flags default false. Accepted local answers return before the existing orchestrator is imported. Local abstentions do not trigger MCP discovery just because a fact is absent.

Optional `BRAG_LOCAL_ESCALATION_ENABLED=true` continues through the same orchestrator, not a parallel LLM implementation:

- Synthesis: lexical knowledge only, no tools or vector calls.
- Current information: documentation-provider scope before availability probes, documentation tool allowlist, and no stale local knowledge candidates in the prompt.
- Repository/runtime evidence: server-configured repository identity is required, providers are scoped by the existing capability plan, and existing evidence gates remain enforced.
- Insufficient/ambiguous/conflicting requests: abstain rather than automatically invoke external services.

Escalation explicitly loses the zero-external-call claim. Generation/tool counts are not fabricated as zero. Provider-aware budgets, context validation, timeouts and cancellation remain in the shared Phase 3 path. Live scoped MCP/provider behaviour has only injected structural tests, not a real-service verification.

The existing JSONB persistence projection stores response source and local decision alongside corpus/release identity, selected context units, source spans, citation map and null embedding identity. History hydration preserves these fields and continues to support historical messages. No SQL schema change is required. The evidence drawer distinguishes local governed knowledge from external investigation evidence; normal prose uses React text rendering. Actual SQL persistence/owner-isolation checks are part of the disposable PostgreSQL CI suite.

## Evaluation and limitations

Artifacts: [rankings and decisions](phase-4-evaluation.json), [initial evaluation](phase-4-initial-evaluation.json), [initial timings](phase-4-initial-performance.json), [final timings](phase-4-performance.json), [source review](phase-4-sources.json), [embedding plan](phase-4-embeddingPlan.json), and [reproduced Phase 3 baseline](phase-4-context-baseline.json). Historical artifacts are untouched.

The main fixtures contain 252 routine queries plus 42 boundary cases. Development has 120 routine queries; 132 routine queries in other domains form the original locked partition. That partition was inspected during the initial smoke run and is now explicitly regression data, **not pristine held-out evidence**. Initial conservative sufficiency accepted only 4/120 development questions. Development-only inspection identified grammar words, code-request parsing and overly broad compound detection; the generic fixes preserve complete coverage checks rather than lowering a ranking-score threshold.

After the implementation freeze, 24 prospective questions (20 routine, four boundaries) were authored directly from sources and run once without further tuning. Labels are agent-authored; independent review is pending. Domain separation reduces leakage but does not eliminate overlapping technical topics. This small sample does not estimate general user accuracy.

| Local gate partition | Routine questions | Accepted | Routine acceptance | Wrong labelled direct answers |
| --- | ---: | ---: | ---: | ---: |
| Development regression | 120 | 23 | 19.17% | 0 |
| Previously inspected locked regression | 132 | 17 | 12.88% | 0 |
| Prospective final | 20 | 2 | 10.00% | 0 |

All 46 boundary decisions agree with their expected labels. Accepted responses agree with the target parents/fact labels and have valid citations/spans, but this is **not a human-verified 100% factual-accuracy claim**. Routine acceptance is poor and misses the intended local-answer coverage goal. Most failures are conservative vocabulary/intent/completeness refusals despite finding the right parent; the report preserves every rejected query and reason. No post-final tuning was performed. Missing code/detail refs and unresolved multi-part requests remain explicit gaps.

Five configurations run the same queries: original 88-parent keyword, original 120-chunk lexical, expanded lexical, expanded QA index and complete local sufficiency. Original corpora cannot return newly added parent IDs, so their zero target-parent hit rates on these new-topic fixtures are **coverage comparisons**, not evidence that the ranking algorithm improved. On the 20 prospective routine queries, expanded lexical Hit@1/Hit@3/MRR are 1/1/1; the QA index and complete gate rankings are retained per query in the artifact. These narrow authored labels cannot justify production semantic-quality claims. Exhaustive precision/recall and nDCG are not invented from incomplete labels. No semantic vector benchmark or live LLM answer benchmark was run.

All 42 accepted evaluation answers made zero external calls (42/42); refused requests also remained offline in the default harness. A fresh child process rejects provider, MCP, orchestrator, SDK and production connector imports and instruments runtime capture, generation, discovery and fetch. This is stronger pipeline evidence than merely reporting a counter, but still not a live deployment observation. Escalation tests use injected services and deliberately report zeroExternalCalls=false.

## Performance and memory

Windows, Node 24.4.1, Intel i5-1135G7 @ 2.40 GHz, eight logical CPUs. Five release-preparation repetitions; 24 warmups per cache variant; 120 measured cases per variant using the same shuffled query mix. No provider latency/cost is included.

| Measurement | Median | p95 |
| --- | ---: | ---: |
| Validated release preparation | 192.18 ms | 205.88 ms |
| Duplicate review | 18.65 ms | 21.77 ms |
| Chunk metadata preparation | 25.00 ms | 31.05 ms |
| Snapshot and lexical index | 96.96 ms | 100.09 ms |
| Warm local processing, uncached | 0.0934 ms | 0.1533 ms |
| Warm local processing, cached | 0.0654 ms | 0.1118 ms |

Cold release load was 267.92 ms and QA index construction 10.00 ms. Approximate retained heap deltas with explicit GC: 5,306,520 bytes for release preparation and 1,247,808 bytes for the QA index. These are process deltas, not exclusive object sizes. Cache remains disabled by default; these tiny timings do not establish a robust production benefit. Original 1,540-record synthetic duplicate stress takes 445.07 ms here; those records are ephemeral test data, not the curated release. No invalid cross-workload percentage speedup is claimed.

## Embedding readiness and environment

`npm run plan:knowledge-embeddings` is an offline dry-run: 246 uncached requests, 126 added chunks and 120 unchanged old chunks. Actual generation is **blocked** because the dedicated Gemini key has not been created. No production key fallback is permitted. Existing `gemini-embedding-001`, native 768 dimensions and request semantics remain unchanged.

`knowledgeEmbeddingPlan.js` keys private cache entries by exact text and the full embedding request specification, verifies vectors, checkpoints each success and reserves per-attempt request/cost limits including retries. Tests cover hard budget stop and resume. `stageKnowledgeRelease.js` uses an exclusive lock, reloads under that lock and connects only after a complete generation. It accepts only explicit isolated database configuration; never imports the dotenv production connector. Staging is idempotent and generation-isolated, without automatic deletion or publication.

The operator must supply an independently checked positive per-million input-unit price. Input units use a conservative UTF-8-byte allowance; the USD cap is an estimate reservation, not a provider billing guarantee. No current price or free-tier assumption is embedded. Private checkpoint contents are ignored by Git. See [environment configuration](environment-configuration.md) for names and safe formatting. Do not enable these execution flags on Render as part of this PR.

## Verification and production status

Local verification: **187 node tests pass** (23 new knowledge-intelligence tests plus the existing 76 foundational, 35 retrieval, 32 context and 21 final-integration tests). The complete offline runner also passes mocked provider/security, adaptive diagnostic and 61 reliability cases. Its historical adaptive-suite banner incorrectly says one real LLM call; offline guards and injected mocks prevent that call. Release and legacy knowledge validators pass. Frontend production build and scoped evidence-drawer lint pass. Full frontend lint has pre-existing unrelated errors documented in Phase 3E; this change does not claim a repository-wide lint cleanup.

Two additional disposable SQL subtests cover expanded generation coexistence with the unchanged original generation and local citation/history ownership persistence. **All 17 hosted PostgreSQL/pgvector tests pass**, including both additions: [isolated SQL run](https://github.com/Vedanto28/BRAG-Better-RAG/actions/runs/48247400571). Hosted [offline/backend and frontend checks](https://github.com/Vedanto28/BRAG-Better-RAG/actions/runs/48247400580) also pass for implementation commit `f3e79fecfbfefbce3b6c859bf56b069553c05338`. Vercel's preview check reports success separately; it does not verify backend activation or semantic quality. SQL uses fixture vectors, so passing it cannot establish semantic embedding quality. Local Docker integration is unavailable; no production database was used.

Review: [draft PR #18](https://github.com/Vedanto28/BRAG-Better-RAG/pull/18), targeting main. GitHub reports the branch mergeable. Implementation changes span the release data/manifest, 11 new RAG modules, configured-agent and shared orchestration integration, evidence persistence/drawer, evaluation fixtures, offline/SQL tests and workflows, plus documentation. The complete file list is the PR's Files changed view. Dependency locks and original knowledge files have no diff.

Remaining blockers: independent source/licence and answer review; major corpus and question coverage shortfall; low routine answer acceptance; dedicated live key; real embedding/vector semantic evaluation; scoped live MCP and generation checks; existing Phase 3 context-retention and Redis comparison-budget limitations; separately authorized deployment verification. Vercel previews are not evidence that these gates passed.

## Activation, rollback and subsequent work

Keep `BRAG_RETRIEVAL_MODE=legacy`, local answering disabled and escalation disabled. Before a reviewed isolated activation: validate the full release and immutable snapshot; review sources and answer completeness; improve acceptance using development data and a fresh independently labelled holdout; authorize dedicated bounded embedding execution; stage and validate a complete isolated generation; bind both lexical/vector identities; test persistence, budgets, tools and overlapping requests; then separately authorize a whole-configuration switch. Process restarts must load the same pinned release and complete generation. Rollback disables local flags and switches both retrieval lanes to the retained legacy configuration. Do not delete old rows or reconcile production automatically.

Graph RAG is **not ready for activation or implementation in this milestone**. The IDs, provenance and deterministic relationships offer a future foundation, but broad curated coverage, answer quality and independent operational verification must come first. This draft ends Phase 4 work with a candid incomplete-coverage verdict and requests review, not merge or rollout approval.
