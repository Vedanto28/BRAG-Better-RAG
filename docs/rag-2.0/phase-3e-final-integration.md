# Phase 3E final integration and readiness report

Date: 2026-12-09. Starting commit: `2b80ce4acef1c367185b64c16d5b8f3227cdecef` (merged Phase 3D). Branch: `feat/rag-v2-final-integration`. The working tree was initially clean; the PR #16 merge was verified on `origin/main`. User edits to `backend/.env` were preserved and excluded from Git. No force-push or merge is authorized.

**Verdict:** the safely verifiable integration is implemented, with explicit remaining quality and external-service limitations. **Production rollout: NO-GO.** Actual Gemini embeddings, semantic hybrid evaluation, live generated-answer faithfulness and live MCP verification remain blocked. Some source-grounded context misses also remain. This report does not declare unconditional completion or authorize activation. Phase 4 / Graph RAG has not begun.

## Repository audit and repaired boundaries

| Severity | Component / evidence | Confirmed finding and disposition |
|---|---|---|
| High | `contextSelector.js`, historical Phase 3D rows `meta-04`, `meta-21`, `meta-20`, `meta-16` | Section gating lost parent concepts; narrow fix intent discarded implementation/algorithm-selection guidance. Generic title-plus-local-BM25 gating and broader explicit/implicit action intent repair three examples and partly improve the comparison. Remaining comparison budget loss is documented below. |
| High | `agentOrchestrator.js`, internal `searchKnowledgeBase` | Existing experimental entry point handled knowledge-only requests; full-parent diagnostic fallback and internal legacy searches could bypass section selection. The common orchestrator now accepts a request-owned V2 integration, with section text, bounded supplemental retrieval and no legacy KB fallthrough. Legacy remains default. |
| High | Provider adapters and `providerInterface.js` | Model fallback previously had no model-specific context check; Gemini hardcoded its generation model. Each candidate now prepares its own bounded context and validates the converted request. Gemini honors the user's `GEMINI_MODEL`; native cancellation is forwarded. Embedding model/dimensions stay unchanged. |
| High | `investigationRepository.js`, `evidence.metadata` | Citation projection was not persisted or hydrated by the actual history path. V2 writes now use one owned transaction and reconstruct source classifications, spans and citation maps. Failed writes roll back. Missing/wrong ownership is denied. Historical messages remain readable. |
| High | `server.js` `/api/sse` and `/api/messages` | Internal MCP transport endpoints lacked an internal caller boundary. Both now require the same process-local capability supplied by the internal client. It is not an environment key, browser token or stored credential. Multi-process transport routing is not live-verified. |
| Medium | `contextSelector.js`, `retrievalSnapshot.js`, `contextAssembler.js` | Repeated tokenization, hashing owned immutable candidates and re-rendering accepted units increased context work. Per-selection token sets, private frozen-snapshot validation and accumulated render strings remove repeated work. Persisted rows still undergo full verification. |
| Medium | `experimentalEmbeddings.js` | Strict experimental embeddings needed transport timeout/cancellation and bounded transient retries. Added exact-text/config cache association, bounded 429/503 handling and safe failure codes. No slicing or dimension change. |
| Medium | Existing frontend lint | Full lint reports 45 errors outside the changed component (including effect state updates and empty catch blocks). The changed Evidence Drawer passes scoped lint and the application builds. No unrelated frontend rewrite. |
| Medium | `gitHubMcpProvider.js` `formatEvidence()` | File-content evidence could reference `repoInfo` before declaration when model arguments omitted owner/repo. Resolved repository metadata now precedes the formatter branch; a credential-free regression test covers this legacy path. |
| Medium | Existing live-oriented test scripts | Legacy hybrid, MCP-evidence and authentication scripts use external services and/or database writes. They were not pointed at production. New isolated SQL and guarded deterministic suites exercise the integration; live legacy scripts remain blocked. |
| Low | Local environment checklist | Core variables are present but credential validity is unverified. Five optional provider entries are placeholders; dedicated experimental credentials are absent. Added a values-free checker and [local/Render configuration guide](environment-configuration.md). Render itself was not inspected or changed. |

Inspection covered governed sources/chunking/metadata/indexing/filtering, both retrieval pipelines and all retrieval call sites; orchestrator and MCP providers; generation routing/adapters; chat, database and existing migrations; auth/ownership; evidence/history consumers; Vercel rewrites; deployment configuration and historical evaluation artifacts. The original database connector loads dotenv and selects `DATABASE_URL`, so isolated code never uses it for connection selection. No production database connectivity check was attempted.

## Final architecture and files

See [architecture and lifecycle](architecture.md) for the complete request diagram. Canonical retrieval fields remain `chunks`, `generalContext`, `debuggingContext`, `retrievalMethod`, `vectorMatchesCount`, `keywordMatchesCount`, `status`, `fallbackReason`; additive experimental telemetry remains separate. Full snapshot and embedding identity checks, eligibility-before-limit SQL, independent lane fallback, bounded candidate counts, weighted RRF and deterministic ranking retain the Phase 3C contracts.

Created integration modules: `ragRuntime.js`, `configuredAgent.js`, `configureRagV2.js`, `ragV2Integration.js`, `providerBudget.js`, `ragEvidencePersistence.js`, `internalMcpAuth.js`, `environmentChecklist.js`, `evaluateFinalIntegration.js`, `verifyLiveIntegration.js`. Existing selector, assembler, token-budget, snapshot, strict embedder, retrieval entry point, provider adapters/router, registry/client, chat route, server, repository and Evidence Drawer were modified at their integration points.

Created tests: `testFinalIntegration.js`, `testPgvectorIntegration.js`, `testEvidenceSqlIntegration.js`, `isolatedSqlGuard.js`; fixtures: `finalRelevance.json`, `answerSupport.json`. Updated the offline runner/package scripts and offline workflow; added the pinned isolated-pgvector workflow. Added this report, the architecture/configuration documents and separate new evaluation/performance artifacts. Historical Phase 3A–3D artifacts and source records are unchanged. The PR's file list is the authoritative complete change manifest.

## Quality and evaluation

The baseline was reproduced before changes and saved in `phase-3e-baseline.json`. `phase-3e-context-regression.json` repeats the same observed 45-query workload, with query-level rankings/spans/omissions and seven context ablations. Previously inspected held-out data is explicitly regression data.

| Metric, same observed lexical workload | Starting Phase 3D | Phase 3E |
|---|---:|---:|
| Previously observed held-out known-parent coverage | 0.7917 | 0.9167 |
| Development labelled-section coverage | 0.8571 | 1.0000 |
| Previously observed held-out labelled-section coverage | 0.6000 | 0.8000 |
| Existing 15 required-evidence fixtures retained | 15/15 | 15/15 |
| Irrelevant context acceptance | 0/3 | 0/3 |
| Included source-span correctness / citation mapping | 1.0000 | 1.0000 |

Failure-stage analysis: Redis stampede `meta-04` recovers its target parent through concept gating; CPU-offload `meta-20` and JWT algorithm selection `meta-16` recover their labelled actionable sections through intent eligibility. Redis comparison `meta-21` improves parent coverage from 0 to 0.5, but still loses stampede sections to complete-unit budget fit (`no_complete_unit_fits`); it is not fully resolved. Timeout ambiguity remains explicitly uncertain rather than diagnostic confidence.

Fresh source-authored evaluation: 24 queries = 8 development, 10 final, 2 ambiguous and 4 no-relevant. Development/final labelled parents are disjoint; topics may overlap historical corpus inspection. Labels came from source records and required spans, not retrieved rankings. They are incomplete and **not independently human-reviewed**. Six answer-support specifications include uncertainty, contradictory observations and injection; they are expectations, not measured live answers.

| Fresh final subset, 10 queries | Hit@1 | Hit@3 | MRR | Known-parent coverage |
|---|---:|---:|---:|---:|
| Unmodified legacy keyword, depth 3 | 1.00 | 1.00 | 1.00 | 1.00 |
| Experimental BM25, depth 5 | 1.00 | 1.00 | 1.00 | 1.00 |
| Lexical reranking proxy, depth 5 | 1.00 | 1.00 | 1.00 | 1.00 |
| Lexical retrieval plus complete context selection | 0.90 | 1.00 | 0.95 | 1.00 |

Fresh final required-text retention is **0.75** across the eight queries with required-text targets. `final-10` (bound caches/concurrency) misses actionable intent and later loses a complete evidence unit to budget; `final-16` (why four error-middleware arguments) loses guidance under diagnosis-only field filtering. These observations were recorded without tuning again on the final set. Fresh no-relevant context acceptance is 0/4. Ambiguous queries are separate; exhaustive precision/recall and nDCG are deliberately null. K is reported separately for first K chunks and first K unique parents; legacy has no Hit@5 claim at depth 3.

Ablations in `phase-3e-evaluation.json`: removing the context gate raises no-relevant acceptance to 3/4, with larger context and no final target-coverage gain. Removing expansion, diversity or compression does not repair the two required-text misses; lexical reranking does not improve this small final subset. The historical observed suite separately records gated/expanded/compressed/citation/no-diversity variants. Actual vector and hybrid ablations are **blocked**, not estimated with fake vectors. No semantic improvement is claimed.

## Isolated SQL, embeddings and reliability

Local Docker CLI exists, but the Linux engine pipe is unavailable. WSL status showed Ubuntu 24.04/WSL2; no system settings or services were changed. Hosted verification removes dependency on local Docker.

The workflow pins `pgvector/pgvector:0.8.2-pg17` to digest `sha256:feb68f4f15446397d8cac7f4fe48fe4586de83160d1fc48b46283312d1a33966`, with disposable loopback database and temporary test credentials. The adapter was tested against **real PostgreSQL**, using deterministic 768-dimensional fixture vectors, not semantic embeddings.

Verified: complete/idempotent transactional staging; composite generation/chunk isolation; readiness; real cosine ordering; filter-before-limit; missing/extra/stale/mixed rows; invalid dimensions/nonfinite/zero norm; interrupted staging rollback; concurrent clients; server statement timeout; terminated connection; cleanup; preserved legacy fixture; complete-bundle publication/rollback. Existing production migrations were not run. Existing schema 001 was created only in the disposable test database for message/evidence tests.

The actual repository persistence entry point passed round-trip, wrong/missing owner rejection, partial-write rollback, overlapping request association, historical response compatibility and credential redaction against real SQL. It stores usage metadata in the same transaction. No new production schema is required.

Real SQL run [48225573609](https://github.com/Vedanto28/BRAG-Better-RAG/actions/runs/48225573609) passed all 15 reported tests (including parent tests). Hosted offline and frontend run [48225573695](https://github.com/Vedanto28/BRAG-Better-RAG/actions/runs/48225573695) passed. These links correspond to implementation commit `527a2fd`; final PR checks must additionally be reviewed for its exact latest SHA.

The dedicated Gemini key has not yet been created. Strict embedding response validation, cache association, retries, cancellation and timeouts pass deterministic injected tests. `npm run verify:live` is complete but **not executed**: it requires explicit dedicated authorization/key and a loopback disposable database, stages a complete verified corpus and records A–F actual rankings. Generation requires a second authorization flag. It never reads ordinary production database/provider variables as fallback. Live MCP collection and independent semantic answer adjudication remain blocked.

## Provider budgets, trust and persistence

Every actual provider attempt has an exact model key and reviewed policy or fails closed. Reviewed built-ins cover GPT-4o-mini, the user's Gemini 3.8 Flash and Qwen 3.8 27B settings; other V2 model policies require explicit review. [OpenAI limits](https://developers.openai.com/api/docs/models/gpt-4o-mini), [Gemini limits](https://aistudio.google.com/docs/models/gemini-3.8-flash), [Groq limits](https://console.groq.com/docs/model/qwen/qwen3.8-27b) inform the registry. Groq's Qwen model is preview. Gemini 3.8 uses supported low thinking rather than the old 2.5 thinking-budget switch. The existing locked SDK is retained; live model/account compatibility is unverified.

The counter remains an explicitly approximate UTF-8-byte estimate. Operational safeguards remain 16,384 estimated total units and 24,000 serialized characters, plus model input/output limits. System/history/query/context/tools/tool receipts/citations and output reserve are included. Provider fallback reassembles to the replacement model's limits. OpenAI/DeepSeek/Anthropic converted JSON and Gemini SDK contents/system-instruction/generation config are verified with fixture transports before any network call. This is not an exact tokenizer or live provider acceptance claim.

The common Mechamaru loop supports knowledge/debugging, repository, runtime and documentation modes through the selected integration, retaining the existing step/tool caps. Read-only tool filtering, repository identity checks, malformed payload rejection, bounded attributed evidence and safe internal KB receipts prevent whole-parent expansion and unlimited raw results. Utility output cannot establish repository facts. Citation-ID validation rejects fabricated/omitted labels. Investigation answers need a cited accepted repository/runtime unit; documentation answers need a cited documentation unit, otherwise they fall back. **A valid source ID or evidence-presence guard does not prove semantic claim support.** Contradiction-aware generation and live faithfulness need review.

Citation persistence includes source file/references, section, parent/chunk IDs, corpus/embedding IDs, content/metadata hashes, retained UTF-16 source spans, origin, evidence type, request/message identity and validation status. Private system/history prompts and credentials are excluded. Redaction markers are explicit; original source hashes are not misrepresented as hashes of redacted stored text. The frontend exposes typed citations, provenance and degradation while retaining historical rendering.

## Measurements and reproducible commands

Local environment: Windows, Node 24.4.1, Intel i5-1135G7, eight logical CPUs. `phase-3e-performance.json` records five preparation/index runs, 18 warmups and 180 reproducibly shuffled query/diversity jobs. Preparation/indexing are outside warm retrieval timings. No live embedding/model/MCP latency is fabricated.

| Local measured stage | Median ms | p95 ms |
|---|---:|---:|
| Corpus preparation including index | 500.02 | 533.04 |
| Independent lexical index build | 8.85 | 10.43 |
| Warm lexical retrieval pipeline | 3.14 | 6.82 |
| Context assembly | 2.21 | 5.63 |
| Explicit metadata filtering | 0.07 | 0.18 |
| Retrieval plus context | 5.81 | 11.53 |

On the separately repeated observed 45-query loop, starting E-complete assembly median/p95 was 2.58/29.59 ms; after changes, 2.67/8.08 ms. Phase 3D's historical 101.15 ms tail was not reproduced in the initial local baseline. These are observed distributions with changed candidate eligibility and host noise, not a controlled end-to-end speedup claim. The repeated interleaved benchmark is the current performance reference.

Hosted Linux real-SQL full-generation validation: five samples 17.74, 15.66, 20.96, 20.93 and 18.21 ms for 120 rows, median 18.21 ms/p95 20.96 ms. Retain full validation at this size; there is no unverified ready-flag shortcut. Initial persistence plus hydration was one 16.04 ms observation; repeated measurements are emitted by the final SQL test rather than turning one sample into a latency claim. Hosted hardware is not asserted to match the local laptop.

```sh
cd backend
npm ci --ignore-scripts
npm run validate:knowledge
npm run test:offline
npm run eval:final
npm run check:env
# Workflow-only disposable SQL configuration:
npm run test:sql
# Dedicated, separately authorized live process only:
npm run verify:live
```

Offline suites: 76 foundational tests, 35 retrieval tests, 32 context tests and 21 final-integration tests; additionally mocked provider/security, adaptive diagnostic and 61 reliability checks. The old diagnostic script's printed “1 REAL LLM CALL” banner is inaccurate under the guarded offline runner: fetch/sockets are blocked and MOCK_LLM is enabled. The full frontend build and scoped Evidence Drawer lint pass; full lint retains 45 unrelated errors. Backend/frontend dependencies were restored with committed locks; no dependency declarations or lockfiles were upgraded.

## Deployment, rollout, rollback and blockers

The [environment guide](environment-configuration.md) lists actual local presence, optional placeholders, backend dotenv examples and Render Key/Value entries. User model settings were preserved. Render/Vercel environment values were not changed and no manual or production deployment was requested. The existing GitHub integration automatically created a successful Vercel preview for the branch. Vercel keeps same-origin `/api` forwarding to Render. A preview build does not verify live backend services or semantic retrieval.

Rollout sequence: validate sources and snapshot; obtain dedicated test credentials; provision disposable pgvector; generate/stage all 120 vectors; verify manifest and embedding identity; build matching lexical lane; run actual A–F evaluation and answer-support review; verify exact model budgets and live MCP repository binding; run owned persistence smoke tests; approve outstanding quality trade-offs; review hosted staging policy, schema/deployment requirements and multi-process publication; obtain explicit rollout authorization; publish/switch both lanes together; monitor status, relevance, spans, degradation and latency.

`BRAG_RETRIEVAL_MODE=legacy` is the current production setting/default. Future V2 publication requires `BRAG_RAG_V2_AUTHORIZED=true`, explicit dedicated experimental database/key and repository identity. Startup only verifies/publishes existing rows and does not create/stage/ingest anything. The current experimental connector is loopback-only, intentionally preventing implicit production Neon selection. An approved hosted configuration therefore requires a separate deployment decision; this implementation does not pretend that enabling an env flag alone makes Render ready.

Rollback is a whole-bundle operation: switch new requests to legacy, clear V2 publication, retain in-flight request leases and never delete/reconcile rows. Process restarts rebuild/verify complete bundles before capturing V2 requests. SQL tests rehearse rollback with the staged corpus and preserve a legacy fixture. Request-owned citation/evidence state is tested concurrently. Distributed/multi-worker coordination and real transport restarts still need operational rehearsal.

| Final acceptance gate | Evidence / status |
|---|---|
| Historical regression recovery | Aggregate targets recovered; Redis comparison remains partial and explicitly documented. |
| Fresh evaluation | Complete; incomplete labels, no independent human review; two required-text misses remain. |
| Real PostgreSQL/pgvector | Passed isolated hosted CI, fixture vectors only. |
| Corpus isolation, publication and rollback | Deterministic and real-SQL tests passed; no production switch. |
| Actual embeddings and semantic hybrid quality | Blocked: dedicated key not created. Harness implemented. |
| Provider framing/budgets | Fixture transport checks passed; actual provider compatibility blocked. |
| Mechamaru/MCP integration | Common-orchestrator injected tests passed; live MCP not verified. |
| Citation/history/ownership | Real isolated SQL round trips and failures passed. |
| Concurrency, cancellation and fallback | Deterministic and isolated SQL tests passed; production/distributed rehearsal pending. |
| Frontend | Build/scoped lint passed; 45 existing full-lint errors remain. |
| Production safety | No production connection, ingestion, migration, activation, deletion, deploy or merge. |
| Phase 3 verdict / Phase 4 | Reviewable integration completed to verified scope; operational readiness blocked. No Phase 4 implementation. |

One draft PR targets `main`. The final report returned with the PR records its exact SHA, hosted check outcomes and mergeability. Do not merge or activate without review.
