# Phase 3D: experimental context intelligence

## Scope, starting state and checkpoints

Started from verified `origin/main` at `a22fdb34869496fed08c9407bfe362a675b2f0ef`, the PR #15 merge. The working tree was clean; fetching confirmed the supplied merge is an ancestor of main. Feature branch: `feat/rag-context-intelligence`. All four checkpoints are implemented experimentally: 3D.1 selection/gating, 3D.2 expansion/extraction, 3D.3 budgets/citations and 3D.4 knowledge-mode plus isolated injected-evidence integration.

Production retrieval remains unchanged and disabled with respect to experimental activation. The governed corpus remains 88 parents / 120 children, with the existing corpus fingerprint, model and 768 dimensions. No schema, ingestion, source knowledge, authentication, frontend or configured MCP provider was changed. Historical Phase 3A–3C artifacts and both original relevance/partition files are preserved.

## Actual audit and data-path findings

| Finding | Evidence | Disposition |
| --- | --- | --- |
| Context follows category order rather than relevance | `retrievalContract.js` renders general before diagnostic context | Confirmed; experimental rendering follows selection order and labels each evidence type. Production function unchanged. |
| Character slicing can cut evidence | `assembleRetrievedContext()` uses `.slice(0, 5000)` | Confirmed; experimental assembly admits complete source units or omits them. |
| Candidate telemetry lacked enough identity to safely recover a child | Phase 3C lane telemetry had ID/score/features only | Confirmed; additive query/filter request binding and manifest identity/hash/source/category fields now accompany lane candidates. |
| Legacy diagnostic fallback reconstructs parent fields | `agentOrchestrator.js` → `buildDeterministicFallback()` | Confirmed; experimental prompt/fallback share the accepted assembly and never reconstruct parent diagnostic arrays. |
| Providers do not share a tokenizer or explicit context-window contract | OpenAI-compatible, Gemini, Anthropic and DeepSeek adapters translate system/messages/tools differently; `providerRouter.js` allows configurable models | Confirmed; use a named conservative estimate or explicit model-specific counter, with independent character limits. Exact cross-provider enforcement is not claimed. |
| Output/tool/history constraints already exist | `AI_CONFIG`: 5000 legacy context characters, 8 history messages, adaptive output 250/500/900, 3 agent steps, 2 tool calls | Confirmed; production defaults unchanged. The isolated harness has its own explicit finite stages and no executable tools. |
| Production persistence would lose citation provenance | `chatRouter.js` → `recordChatInteraction()` stores answer text and diagnostic match IDs; it does not store new citation maps/spans | Confirmed activation blocker. Added a pure projection for an injected sink; no DB writer or schema was changed. |
| Internal MCP retrieval remains legacy | `mcpServer.js` serializes `retrieveContext()` results; orchestrator appends raw tool messages and separately formats evidence | Confirmed; no production registry/tool path is redirected. Tool-mode integration here is a separate injected harness. |
| Named Error classes can be missed by all-caps identifier recognition | Development query `PayloadTooLargeError` occurs exactly in source but Phase 3C exact-identifier feature is zero | Confirmed; a context-only whole-token Error/Exception Boolean gate handles this without changing BM25, RRF or the historical benchmark. |
| Docker integration remains blocked | Read-only Docker info cannot reach `dockerDesktopLinuxEngine`; no authorized isolated database configuration was supplied | No engine configuration, container, image or service was started. Live integration remains blocked. |

Inspected the requested snapshots, ranking, filters, embeddings/vector adapter, metadata/index modules, generation adapters, orchestrator, retrieval contracts, MCP evidence handling, chat/persistence paths, existing tests and documentation. Baseline offline tests passed before edits: 111 deterministic tests, mocked provider/security groups and 61 reliability checks. Initial Phase 3C context measurements included 1474 characters for `SQLSTATE 40P01`, 1098 for `What are embeddings?`, and 1961 for `Who won the football match?`; these establish behavior, not a controlled performance comparison.

## 3D.1: selection and relevance gate

`contextSelector.js` accepts the actual canonical retrieval result, an authoritative branded immutable snapshot, query, original filters/options and cancellation signal. It separates candidate ranking from context decisions. It does not modify the retrieval result, ranking scores or production defaults.

Canonical chunks are validated against the snapshot. Recoverable vector/lexical telemetry includes corpus identity, source, category, content and metadata hashes; each recovered ID resolves through and is revalidated against the authority. `requestIdentity = SHA256(canonical({query,filters,filterOptions}))` binds candidates to the original query and filter options without duplicating query text in telemetry. Failed lanes cannot provide candidates. Both raw and recovered candidates must satisfy the same explicit eligibility set. Requests with mismatched bindings or stale hashes fail closed. This is an in-process consistency check, not a signed attestation of remote search quality.

The provisional lexical gate accepts local exact technical identifiers, exact named Error/Exception tokens, at least two covered local query terms with coverage >=0.34, or a single topic token present both locally and in the title. A valid vector candidate at its recorded retrieval threshold may be accepted independently of lexical overlap: weak lexical overlap alone never disqualifies a validated semantic-lane match. Raw similarity and retrieval/reranking features remain ranking signals, not probabilities. Mock vectors verify this branch structurally, not semantically.

Statuses distinguish `useful_knowledge`, `uncertain_matches`, `no_relevant_knowledge`, `retrieval_unavailable` and `partial_retrieval`. Absence of accepted context is scoped to this request/gate/filter set; failed retrieval never establishes corpus-wide absence. The generation instructions and deterministic fallback acknowledge insufficient context or request targeted evidence instead of promoting curated hypotheses to facts.

The existing ranking order is the primary preference. Optional bounded diversity subtracts up to 0.15 times the maximum section-local token Jaccard overlap from inverse candidate rank. It is a soft redundancy preference, not a one-child-per-parent rule. Exact chunk/content duplicates and identical accepted text are suppressed; repeated terminology alone does not identify a duplicate. Original rankings, selection features, origin and omitted reasons remain inspectable.

Development-only gate comparison tests minimum coverage 0.25, 0.34 and 0.50 at two local terms. All three find 15 known target-parent occurrences across the 13 development queries (16 labelled target occurrences). The default 0.34 was retained; no parameter was chosen using held-out or prospective rankings. Previously inspected held-out queries are explicitly regression inputs, not pristine tuning evidence.

## 3D.2: bounded expansion and extraction

Expansion uses only the validated parent-child index. Default expansion is off in the low-level selector; comparison E explicitly enables it. When enabled, at most two children (configurable 0–6) can be added from the same parent, and only when an explicitly requested complementary section is identified. Seeds are the original selected candidate list; added children never recurse. IDs, hashes and filter eligibility are checked again. Every expansion records its seed and `complementary_section_requested` reason.

Diagnosis-only requests exclude `fix-search`. Fix/retry/release intent can admit remediation. Intact diagnostic records undergo the same complete-field eligibility policy, so inherited `Typical Fix`/`Code Search Hints` cannot bypass it. This deterministic intent heuristic is deliberately provisional: it misses some implicitly actionable questions. Known section losses are reported below rather than hidden by changing held-out intent rules.

`contextCompressor.js` performs no generation or paraphrasing. Source units are complete paragraphs, structured fields (including all investigation steps in a field), and fenced code. Wrapped sentences are not split into physical lines. Unclosed code units are omitted rather than repaired. Recognized negation/qualification/version units are retained together with selected material; if those complete qualifications cannot fit, the compressed candidate is omitted. The algorithm does not infer universal semantic claim boundaries; unrelated-paragraph dependencies and upstream chunks already split inside prose require further review. Source fidelity is not a guarantee of semantic faithfulness.

Retained spans use **half-open `[start,end)` UTF-16 code-unit offsets into original `chunk_text`**. Reconstruct text as `spans.map(s => chunk_text.slice(s.start,s.end)).join('\n')`. A full retained chunk uses `[0,chunk_text.length)`. Separators between extracted spans are new formatting, not source claims. Citation content/metadata hashes always refer to the full authoritative chunk, never a fabricated compressed hash. Original chunks remain available through the immutable snapshot.

Compression-disabled comparison keeps all complete policy-eligible fields if they fit, or omits the whole candidate. Diagnosis-only field eligibility applies in every mode; optional compression adds budget-driven extraction. Oversized external observations are always indivisible and omitted whole. No sentence, code block or instruction is shortened merely to reach a limit.

## 3D.3: token budget, structure and citations

`tokenBudget.js` accounts for serialized system instructions, current user message, the actual bounded conversation history, supplied tool schemas, context JSON/labels/delimiters, external observations, provider overhead reserve and output reserve. It exposes separate knowledge/evidence caps and full-input accounting, plus unused capacity.

Provisional experimental limits:

| Limit | Default |
| --- | ---: |
| Operational model token ceiling | 16384 |
| Knowledge context estimate | 2400 |
| External evidence estimate | 1800 |
| Output reserve | 900; actual adaptive limit replaces this in the knowledge orchestrator |
| Provider overhead reserve | 256 |
| Serialized input character safeguard | 24000 |
| Rendered context character safeguard | 12000 |

The default counter is `utf8-bytes-conservative-estimate-v1`, **not an exact tokenizer**. It is intentionally conservative for common byte-based tokenizers, can substantially overestimate normal English and cannot prove the transport/model's exact count. JSON transport escaping is counted as additional safety margin. Provider-specific templates and framing may differ. A named injected counter can represent a reviewed model tokenizer; its `exact` claim belongs to that configured counter, not all providers. The operational ceiling is not a claim that every configurable provider has that window. Before live use, select the provider/model first and supply reviewed limits/counter/overhead. Character safeguards remain independent.

Evidence has its own cap and is reserved before knowledge admission so curated material cannot silently crowd observations out of the full-input budget. Knowledge retains relevance order; general context is not automatically placed first. If base instructions/history already exceed the full budget, generation is refused and a budget-specific fallback is returned. No text slicing is used to repair over-budget input.

`contextAssembler.js` returns selected units, rendered context, general/diagnostic/external sections, citation map, counts/estimate/method, budget and unused capacity, omitted reasons, expanded/compressed counts, corpus identity, retrieval status and distinct context/relevance statuses. A successful retriever can produce zero accepted units. Canonical retrieval fields are unchanged. Internal generation inputs are available to the local assembler caller; response diagnostics omit internal system instructions and conversation history, retaining a prompt hash for verification.

Request-local citations use a ledger keyed by corpus/chunk or attributed evidence revision. Only admitted units allocate labels. Updates preserve labels; if a previously included unit is omitted later, its old label is rejected for that stage. Knowledge provenance retains actual child/parent IDs, corpus identity, section, source file, original references, both hashes, retained spans, retrieved/telemetry/expanded origin and expansion seed. External revisions retain explicit provider-owned classification, source and content hash.

`contextCitations.js` detects unknown, omitted and malformed citation IDs. Invalid generated IDs cause deterministic fallback in the harnesses; diagnostics retain the original rejection separately from final citation validity. Malformed markers are reported by output offsets rather than echoing arbitrary generated text. **Valid IDs do not establish semantic claim support, citation faithfulness or answer quality.** Those remain unverified.

## Trust boundaries and Mechamaru integration

Prompt units have allocator-owned labels and evidence-type headings followed by JSON-quoted source payloads. Newlines, quotes, source citation markers and tag delimiters cannot close the payload or allocate new citations. JSON decoding recovers the original retained text. Types are explicit: curated general, curated diagnostic, repository evidence, runtime observation and external documentation. Generated conclusions remain agent inference. Neither relevance scores nor source text can change code-enforced tool exposure or stage limits. These structural controls are not proof that a real model will resist every prompt injection.

`runExperimentalAgent()` now requires a validated snapshot (factory retrievers provide it automatically). Snapshot-free Phase 3C wrappers must supply `snapshot`; they can no longer silently bypass context selection. Existing local regression tests were migrated to verify exact source text after JSON decoding instead of requiring raw newlines in a quoted prompt. The production chat route still passes only credentials/history and does not activate experimental injection.

The knowledge-mode orchestrator assembles once after its base instructions/history/output limit are known. That assembly supplies generation and fallback. `contextFound` and diagnostic match IDs reflect accepted knowledge, while retrieval diagnostics preserve the original candidate IDs/status. Omitted parent metadata cannot re-enter fallback. Citation validation is separate from retrieval diagnostics. Request cancellation propagates; injected generation has a finite deadline. Repository/MCP routes remain refused by this knowledge-mode seam.

`runExperimentalInvestigation()` is a separate isolated tool-mode state machine, not a registry rewrite. It requires explicit provider adapters and generator functions. It exposes no executable tool schemas, reads no MCP environment configuration and performs no persistence. Maximum three generation stages allow at most two explicitly supplied observations after the initial context stage. Each stage reassembles once with accumulated evidence, a shared citation ledger and full budgets; earlier full prompts/responses are not blindly appended. Adapter-owned evidence type overrides any claimed type in an untrusted payload. Collection/generation failures use safe reasons and fallback; operations have bounded deadlines and cancellation. A caller supplying a live function must separately authorize its service use: the harness cannot prove arbitrary injected code is a mock.

The production evidence path remains `mcpRegistry` → owning provider/formatEvidence → tool-role messages and `externalEvidence` → generation → `chatRouter` persistence. It has not been replaced. `contextPersistenceProjection.js` supplies pure typed records for an injected sink and round-trip tests; production `recordChatInteraction()` would still discard detailed citation maps/spans. This is an explicit Phase 3E activation blocker, not claimed production persistence integration.

## Evaluation methodology and actual findings

Reproduce from `backend`: `npm run eval:context`. Machine-readable [phase-3d-context-evaluation.json](phase-3d-context-evaluation.json) contains all 315 query/configuration records, selected text and spans, citation maps, omitted reasons, budgets, gate comparison, timing and environment. It writes only the new Phase 3D artifact.

Workload: the original 30 queries with unchanged partitions plus 15 source-reviewed context fixtures. Seven are context regressions; eight use parents absent from all previous target labels (including ambiguous-query labels). Required complete evidence text and excluded sibling sections were authored from source before benchmark execution, not generated from retrieval rankings. The new labels are engineering review, **not independent human adjudication**. They were excluded from gate-parameter selection and, once inspected, must not be treated as pristine for future tuning. Independent review and a fresh locked set remain prerequisites for activation.

All variants share one real local lexical retrieval response per query, with Phase 3C default fusion/reranking/diversity and the vector lane explicitly disabled. A uses unchanged Phase 3C 5000-character context assembly, not the production legacy keyword retriever. B adds gating; C enables selective expansion; D enables optional extraction; E adds prompt citations and complete provenance. All new variants retain identical finite safety budgets. Thus B–E are controlled incremental variants, not unsafe unlimited context modes. Additional E-without-gate and E-without-diversity runs support ablation.

Coverage measures **known targets**, not exhaustive precision/recall. Section coverage is separate from retaining a required evidence string. Source-span reconstruction and citation-ID validity measure structure, not semantic support. Empty contexts have no source/citation accuracy denominator. Ambiguous and no-relevant cases are separate from targeted cases.

### Before/after

| Cohort | Phase 3C A | Complete E | Interpretation |
| --- | ---: | ---: | --- |
| No-relevant context acceptance (3 queries) | 1/3 | 0/3 | Rejects the known football incidental match; too small for a general abstention claim |
| Known parent coverage, original development (13) | 0.9615 | 0.9615 | No extra parent loss after exact Error-class handling |
| Known parent coverage, previously observed held-out (12) | 0.9167 | 0.7917 | **Regression**; broad Redis queries lose labelled parents under the provisional local gate |
| Labelled section coverage, original development (7 labelled) | 1.0000 | 0.8571 | Intent heuristic excludes a requested actionable section |
| Labelled section coverage, previously observed held-out (5 labelled) | 0.8000 | 0.6000 | Intent/gate tradeoff remains unresolved |
| Required evidence coverage, 15 new context fixtures | 1.0000 | 1.0000 | No required string lost in this finite set; not proof of global semantic preservation |
| Required evidence coverage, 8 prospective queries | 1.0000 | 1.0000 | Independent review still needed |
| Mean context characters, prospective queries | 2007.375 | 1906.750 | Includes citation/quoting overhead in E |
| Mean context characters, observed held-out | 1910.083 | 1719.750 | Smaller context accompanies labelled coverage loss; not an unconditional improvement |
| Exact duplicate-content rate | 0 | 0 | No aggregate duplicate reduction demonstrated on this workload |
| Included span reconstruction | 1.0000 | 1.0000 | Source identity only |
| E prompt citation mapping / unknown-ID rejection | unavailable in A | 1.0000 / 1.0000 | Structural validation only |

Known losses are preserved in the artifact: `meta-04` Redis stampede and `meta-21` Redis failure comparison lose known parents to the local gate. `meta-20` moving CPU work off the event loop and `meta-16` selecting a JWT algorithm lose labelled remediation sections because the narrow intent classifier does not recognize their wording. Ambiguous `timeout` also loses plausible labelled parents; its labels are incomplete and it is not pooled with targeted accuracy. No held-out-specific rule was added to conceal these results.

### Ablations and limitations

- B and C have identical accepted outputs on this workload: the recoverable candidate pool already contains relevant siblings or no additional complete unit fits. Controlled one-child regression fixtures verify expansion correctness; no corpus-level expansion-quality benefit is claimed. Expansion relevance is unavailable when no expanded unit is admitted.
- D admits some additional complete extracted material within the same budget; context can grow relative to B because more useful units fit. All 15 required-text labels remain retained with compression enabled and disabled. This does not establish preservation of every unlabelled qualification.
- Removing diversity does not change aggregate known-target coverage here. Its CPU cost and future relevance value need further development-set evaluation.
- Removing the gate restores held-out known-parent coverage to 0.9167 but also restores no-relevant acceptance to 1/3. It does not fix the intent-based section exclusions. This is a real unresolved tradeoff, not calibrated confidence.
- Citation labels add small formatting cost; their mapping/unknown-ID tests do not establish claim support. No live generation or semantic answer-quality comparison was performed.

### Performance

Windows, Node v24.4.1, Intel i5-1135G7 @2.40GHz, eight logical CPUs. Each configuration performs 45 assemblies three times (135 measured calls); corpus preparation and retrieval are outside assembly timers. Configuration order is fixed, with JIT, GC and machine-load effects. These are absolute local observations, not a speed-improvement claim. First context samples are included; configurations are not randomized. Three-sample per-query p95 is the maximum observation.

| Assembly | Samples | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| A: original character assembly | 135 | 0.0230 | 0.0763 |
| B: relevance-gated | 135 | 8.3327 | 78.2683 |
| C: expansion enabled | 135 | 9.9423 | 86.0977 |
| D: compression enabled | 135 | 11.5900 | 88.9395 |
| E: complete | 135 | 11.4239 | 101.1507 |
| E without diversity | 135 | 10.1080 | 18.6503 |
| E without gate | 135 | 87.4729 | 161.4168 |

The timing differences across variants include warm-up/workload effects and are not a proven optimization. End-to-end **injected generation** measurements (three each) include local retrieval, actual knowledge-mode routing/assembly and a zero-network fixture generator: embeddings query median 11.6620ms, pool-timeout query 24.6139ms and football query 13.6826ms. Real provider/network latency is unavailable. No real vector latency or semantic answer-quality measurement is fabricated.

## Verification

`npm run validate:knowledge`: 23 backend + 21 debugging + 44 general/project records, 88 unique IDs. No dependency or lockfile changes.

`npm run test:offline` is the aggregate offline command. It clears inherited credentials, disables dotenv loading and blocks external operations through the existing guard. Results: 76 existing governance/contract/chunking/metadata tests, 35 Phase 3C tests, **32 new context tests**, existing mocked provider/security groups and **61 reliability checks** pass. `npm run test:context` runs only the five new suites. Existing Actions CI is preserved and picks up the expanded aggregate on the draft PR. Hosted CI results are checked separately after push; Vercel checks are not context correctness or semantic quality tests.

Coverage includes empty/weak/degraded retrieval, vector match acceptance with weak lexical overlap, exact Error names, candidate/query/filter/hash validation, optional diversity, duplicate suppression, selective bounded/nonrecursive/filter-preserving expansion, no diagnosis-only remediation expansion, whole-step/paragraph/code/Unicode handling, unclosed blocks, qualification preservation, span reconstruction, output/history/tool/full-input accounting, hard character limits, injected counting, omitted/unknown/malformed citations, stable update labels, hostile source payloads, general/diagnostic/external classification, consistent prompt/fallback, private history exclusion, finite deadlines, cancellation, injected multi-step evidence and pure persistence projection. Exact source text still reaches the model after JSON decoding. Original legacy provider/retrieval paths remain covered by existing tests.

Unsafe/live `npm test` integration paths are not run: real providers, production Neon and database-writing ownership tests remain outside the offline allowlist. No production credentials were inspected, printed or used. All tool-mode observations and generation in the new tests are explicit fixtures.

## Isolated vector readiness procedure — not executed

Observed Docker status: the CLI exists, but its read-only info request cannot connect to the Docker Desktop Linux engine. No explicit experimental DB configuration was supplied. Do not start the daemon, change system settings, use `.env`/`DATABASE_URL`, pull images or create a DB automatically as part of this milestone.

After separate non-production and provider authorization:

1. Have the operator make Docker or a disposable local PostgreSQL/pgvector service available and verify its identity. Use a dedicated loopback port and database named `brag_experimental_phase3d`, a dedicated role and newly chosen disposable credentials. Never tunnel production behind a local name.
2. Provision pgvector explicitly **in that disposable DB**. The existing adapter intentionally does not install extensions. Do not run production migrations.
3. Construct an explicit config object with `authorizedNonProduction:true` and a local URL such as `postgresql://<disposable-user>:<encoded-disposable-password>@127.0.0.1:55432/brag_experimental_phase3d`. Do not print it or use the production environment as a fallback.
4. Load/validate the snapshot, create a strict embedder with an explicitly supplied authorized experimental key (or deterministic vectors for a SQL-only integration test), and call `connectExperimentalVectorStore({config,snapshot,embedder})`.
5. Only after explicit schema authorization, call `initialize({allowSchemaCreation:true})`. Prepare a complete embedding batch, stage it, verify every row/hash/dimension and `ready` generation, then test eligibility-before-LIMIT and wrong/mixed generation rejection. Preserve existing generations; do not delete/reconcile rows automatically.
6. Build the matching lexical index from the same snapshot and run real retrieval/context smoke tests. Fixture vectors establish SQL/pipeline behavior only; semantic quality requires real correctly configured embeddings and reviewed judgments.
7. Close the dedicated client. Keep any disposable teardown an explicit operator action. Commit no keys, connection strings or runtime embedding caches.

This is a documented future procedure, not authorization inferred to execute it now.

## Phase 3E prerequisites and compatibility

- Resolve isolated pgvector availability; execute real SQL/generation completeness tests and authorized real embedding evaluation.
- Independently review labels and freeze a fresh evaluation set. Resolve gate/intent losses and measure semantic answer support with real generation before claiming relevance/faithfulness improvement.
- Resolve the actual provider/model before budgeting, supply reviewed tokenizer/window/transport overhead and reserve limits, and validate them against provider usage.
- Review evidence freshness, multi-step integration and persistence of full citation/span provenance. The isolated tool harness is not full production MCP orchestration integration.
- Publish a fully validated bundle of both retrieval lanes, snapshot, assembler settings and model-budget configuration atomically. Each overlapping request retains its own immutable bundle and citation ledger. Revalidate after restarts; partial preparation never becomes active.
- Retain legacy retrieval and context behavior for whole-bundle rollback. No automatic deletion or stale-row reconciliation. Activation requires a separate review and explicit authorization; this PR does not merge or activate anything.

Compatibility change is confined to the local experimental harness: wrappers must provide an authoritative snapshot. Canonical retrieval fields and `metadata.id` parent semantics remain unchanged; telemetry additions are additive. Production routes, provider selection, credentials/authentication, MCP permissions, schemas, embeddings and legacy context defaults are unchanged.

## File map

New modules: `contextSelector.js`, `contextCompressor.js`, `tokenBudget.js`, `contextAssembler.js`, `contextCitations.js`, `contextPersistenceProjection.js`, `experimentalEvidenceHarness.js`, `contextEvaluation.js`, `evaluateContext.js` under `backend/src/rag/`.

Modified integration: `experimentalRetrieval.js` (additive candidate/request attestation), `experimentalAgentHarness.js` (mandatory assembly/snapshot), `agentOrchestrator.js` (guarded injection/diagnostics/fallback).

Tests/commands: five new `testContext*.js` suites, `contextRelevance.json`, updated Phase 3C orchestrator regression assertions, `runOfflineTests.js`, and backend package scripts. Documentation/artifacts: this document and the new Phase 3D evaluation JSON. Historical artifacts, source data, package-lock and existing CI workflow are unchanged.
