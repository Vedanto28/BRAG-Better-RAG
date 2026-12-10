# Phase 4 completion review

**Engineering: INCOMPLETE. Experimental merge: NO-GO. Production activation: NO-GO.** The implementation is reviewable on PR #20, but broad natural-language quality and independent factual validation have not met the requested gates. This report is an honest checkpoint, not a claim that Phase 4 is complete.

## What changed

The release grew from **264 parents / 296 chunks / 203 QA entries / 788 phrasings** to **268 / 300 / 248 / 968**. The 88 original legacy parents remain intact. All 44 diagnostic parents have a governed QA answer. Four new source-reviewed parents cover PostgreSQL pooling and transaction error recovery, Node worker messaging, and Express router mounting. The two minimal code examples are original and sourced to official documentation. The new QA source spans and hashes validate; source review is agent-assisted, with independent human review pending.

Local retrieval now indexes answer-bearing text and reviewed concept aliases. The answer policy identifies requested facets, checks authored facet-to-source links on annotated records, preserves unknown modifiers and explicit version gates, and distinguishes explanatory why questions from diagnostics. Other records still use the governed FAQ vocabulary as a compatibility path; the concept/facet contract is **not** comprehensively annotated across the corpus. The policy version is included in release identity so the answer cache changes with selection semantics. QA-only changes still leave the corpus identity unchanged; the four new parents changed it.

The engine can compose two or three independently accepted clauses with separate citations, deduplicated source units, a 12,000-character/24-unit bound and explicit version conflict rejection. It resolves a small set of request-local, single-topic follow-ups. It does not yet safely resolve all pronouns, multi-record causal questions or all conflicts. Diagnostic answers group possible causes, investigation, evidence and resolutions and say explicitly that no repository defect has been observed. Two inherited diagnostic references that advised logging whole environment or user objects were excluded from released answers; the legacy corpus remains untouched.

## Measured quality

| Check | Before | Current | Result |
| --- | ---: | ---: | --- |
| Backend canonical questions | 30/30 | 30/30 | Passed |
| Reviewed backend variations | 81/90 | 81/90 | Passed the 90% threshold exactly |
| Six unindexed paraphrases | 0/6 | 2/6 | Improved, still weak |
| Historical routine regression | 42/272 | 39/272 | **Regressed** |
| Canonical diagnostic QA | 3 released | 44/44 accepted | Structural coverage passed |
| New-entry accepted answers with target parent, valid spans and zero reported calls | 111/111 | 113/113 | Structural checks passed |

The six unindexed examples are a small, previously inspected regression set, not a fresh held-out benchmark. The 272 routine cases and 30+90 backend questions are also previously inspected; they cannot establish independent accuracy. Three net routine regressions remain. The full row-level results, reasons and performance are in `phase-4-completion-regression.json` and `phase-4-completion-backend-evaluation.json`. A representative, independently judged 200-query final partition was not completed. We therefore cannot measure the requested 60% routine acceptance or 95% independently reviewed correctness. No denominator was adjusted and no rejected answer was counted as success.

## Runtime and performance

The configured-agent smoke test uses the offline guard, blocks imports of providers/vector runtime/MCP/database modules, blocks transport, and instruments generation, MCP discovery, MCP execution and runtime capture. A cold standard answer and concurrent natural, compound and diagnostic requests were accepted with **zero observed external-call attempts**. This demonstrates that accepted local answering needs no AI key or vector database in this test; authentication and persistence in a deployed application have separate requirements. Authorized LLM-only fallback on a general knowledge miss was covered with a mock and no MCP discovery. No live provider, pgvector or MCP quality claim follows from these tests.

On Windows, Node 24.4.1, an i5-1135G7 with eight logical CPUs, five preparation runs had median **610 ms** and p95 **745 ms**. Index build was **62 ms** in the measured run. After 24 warmups per variant, 120 uncached local requests had median **0.324 ms**, p95 **1.327 ms**; 120 cached requests had median **0.218 ms**, p95 **0.562 ms**. These local timings exclude network and production persistence. Memory samples and test ordering are in `phase-4-completion-performance.json`.

## Verification and gates

`validate:knowledge`, `validate:release`, `test:local` (33/33), `test:offline`, `plan:knowledge-embeddings`, and the frontend build passed locally. The embedding plan reported no provider call and no database connection. The offline runner sanitizes credentials and blocks network operations. `git diff --check` was run; its trailing blank-line finding was corrected before the final diff check. Isolated PostgreSQL tests were not run locally because no explicit disposable database was configured; PR checks must provide that evidence on the final commit. Hosted checks were pending at the time this text was prepared and must be checked after push.

| Gate | Status | Evidence |
| --- | --- | --- |
| 60% representative routine acceptance | Pending | No fresh representative set; historical 39/272 |
| 90% reviewed variation acceptance | Passed | 81/90 = 90% |
| 95% independent factual correctness | Pending | No independent human adjudication |
| Unindexed paraphrase improvement | Passed, limited | 2/6 vs 0/6 |
| Broad complete multi-record composition | Failed | Simple independent clauses work; causal synthesis incomplete |
| Broad diagnostic QA | Passed structurally | 44/44 canonical questions and valid spans |
| Zero external attempts on accepted configured local path | Passed in offline smoke | Instrumented guard and counters |
| Safe repository-claim boundary | Passed in tests | Diagnostics marked as hypotheses |
| Unsupported/version/ambiguous handling | Partial | Tests pass; not representative |
| No critical historical regression | Failed | 39/272 vs 42/272 |
| Hosted CI | Pending | Final commit must be checked |
| Provenance/citation integrity | Passed structurally | Release validator; accepted target and spans |

## Next review and rollout

Review the six lost historical cases and the remaining paraphrase failures using the row artifacts. Finish source-backed facet annotations and genuinely complete multi-record comparison/diagnostic composition. Create a fresh 200-question benchmark with predeclared facts and routing, keep tuning and locked partitions separate, and obtain independent human review of accepted answers. Do not promote the present 39/272 or 2/6 result into a production quality claim.

For a future authorized activation, validate the pinned release and corpus identities, stage and verify an isolated complete embedding generation, verify vector and keyword lanes match, run integration and live provider/MCP checks, confirm citations and answer correctness, then switch both lanes in one reviewed operation. Roll back both lanes together to the legacy configuration if monitoring finds a regression. Current defaults remain `BRAG_RETRIEVAL_MODE=legacy` with local answering and experimental escalation disabled. No ingestion, production migration, live embeddings, production records or deployment were changed here.

Machine-readable artifacts: `phase-4-completion-checklist.json`, `phase-4-completion-knowledge-coverage.json`, `phase-4-completion-diagnostic-coverage.json`, `phase-4-completion-backend-evaluation.json`, `phase-4-completion-regression.json`, and `phase-4-completion-performance.json`.

## Quality closure — 2026-12-10

Starting main: `5f0a0a01aa688163767882197e072a7708f62ef7`. Branch: `fix/phase4-quality-closure`. This section supersedes the checkpoint numbers above while preserving the original report.

The six previously accepted historical answers were recovered through changes to explanatory intent compatibility, candidate selection between general and diagnostic answers, and removal of the redundant topic rejection after source qualifier coverage succeeds. The previous historical target set has a focused regression test. The first rerun accepted 52/272 routine cases (28 development, 21 historical locked, 3 prospective); the prior checkpoint accepted 39/272 and the earlier reference accepted 42/272. All original accepted cases were retained in that run. Final machine-readable evidence is `phase-4-quality-regression.json`.

All 248 QA entries now have canonical concept aliases and facet-to-span references. New annotations conservatively label the existing governed intent, rather than pretending that every short definition supports implementation, limitations or remediation. Diagnostic references preserve separate symptoms/causes/checks/resolutions. The two explanatory diagnostic entries for serializable retries and instance-local cache consistency were explicitly labelled with mechanism spans. The source documents, review dates, 268 parent records, 300 chunks, 968 phrasings and original legacy corpus were preserved. This is source-linked annotation coverage, not independent semantic annotation review.

Bounded definition comparisons compose separate cited definitions and explicitly label their scope. They do not claim to establish every operational trade-off. Shared-topic clauses preserve the original bounded pronoun resolution. Follow-ups may use a preceding question only after that question independently passes sufficiency; they do not depend on an exact FAQ match. Comparison follow-ups resolve against the request-local topic. Broad causal synthesis and complete operational comparisons remain limited. Existing safe abstentions, explicit versions and evidence boundaries remain required.

### Fresh benchmark and measurements

`backend/test/fixtures/phase4QualityBenchmark.json` contains 200 agent-authored questions: 160 natural/practical source-targeted questions, 20 boundary/outside-coverage cases, ten compounds and ten follow-ups. No question exactly overlaps the FAQ index. There are 66 development and 134 initially locked questions. Expected source facts, facets, parents and routing were recorded before execution. Four related questions are grouped by topic within the initial partitions. Follow-ups and compounds can reuse topics from those groups, so the partition is not a strict topic-disjoint semantic holdout. The author knows the queries. A single-concept regression test and follow-up changes occurred after the first evaluation, so the rerun is disclosed as regression evidence; it is not an untouched independent final partition.

Baseline main was executed from a detached temporary worktree with the same locked local dependencies. On the same 200-question workload, baseline accepted **61/180** in-scope questions (33.9%); improved deterministic matching accepted **66/180** (36.7%) in the first comparison. Overall complete-answer coverage was 61/200 and 66/200. The final artifact may include further follow-up recoveries; use `phase-4-quality-benchmark-results.json` for exact final counts. All accepted answers in the comparison matched expected parents, retained the labelled source spans and had valid citations. These are automated structural checks, not a 100% factual-correctness judgment. Whole-source-span retention is conservative and can penalize a concise answer. Expected local routing does not mean acceptance is mandatory when completeness is unavailable. The reported routing agreement includes conservative abstentions as disagreements, rather than counting them as successes.

Baseline median/p95 response time was 16.6/32.9 ms; improved deterministic median/p95 was 21.0/43.2 ms in the comparison run. These are a single ordered pass per configuration, not a statistically controlled speed improvement. Memory, preparation/index time, every returned answer, rejection reason, source span and expected fact are saved in the result artifacts. Cold/concurrent configured-agent execution and no-provider/no-MCP behavior remain covered by the aggregate offline suite. The benchmark transport-attempt counter was zero, and offline tests block socket/DNS/HTTP/provider operations. Accepted local responses require no external AI service or vector database. Application storage/authentication are separate concerns.

Deterministic matching remains below the 60% target. A local ONNX/Transformers semantic encoder was **not implemented or measured**. No model, package, license or resource decision was fabricated. Semantic-only and local lexical/semantic hybrid comparison remain uncompleted requirements; there is no evidence here justifying adopting a mandatory encoder. Similarity would still have to pass the same facet, applicability and evidence gates.

### Verification, review and readiness

Commands: `validate:knowledge`, `validate:release`, `test:local`, `test:quality`, `test:offline`, `plan:knowledge-embeddings`, frontend build and `git diff --check`. The new quality tests are included in the offline runner. Hosted results must be verified on the pushed commit; isolated PostgreSQL is evaluated by the existing disposable CI job, not production storage. No ingestion, schema changes, production credentials or live embeddings were used. Legacy retrieval and disabled experimental defaults remain unchanged.

Review-ready accepted answers, expected facts and source links are in `phase-4-quality-human-review.json`. Independent reviewers must fill the empty verdict/reviewer fields. No independent human review occurred.

Verdicts: **Engineering completion INCOMPLETE** (optional semantic comparison, comprehensive operational comparisons and robust general paraphrase completeness remain unfinished); **answer-quality target attainment FAILED** (measured acceptance below 60%; independent 95% factual gate pending); **experimental merge readiness NO-GO** pending quality review; **independent factual review PENDING**; **production activation readiness NO-GO**. Passing CI alone does not alter these decisions. Live provider generation, embedding compatibility/semantic evaluation and scoped MCP verification remain operational prerequisites. Preserve the existing reviewed activation/rollback procedure above.

### Final revised benchmark result

The final revision preserves 200 questions while adding **20 diagnostic questions and five definition comparisons** to the original set. It now has 65 development and 135 initially locked cases, all disclosed as regression after evaluation-driven operator handling. On this exact revised workload, main accepted **50/180 (27.8%)** in-scope cases, and the final implementation accepted **75/180 (41.7%)**, or 75/200 overall coverage. All 75 accepted answers had expected parents, retained labelled facts and valid citations. External transport attempts were zero. The final median/p95 was **22.6/49.3 ms** in one pass. The benchmark includes 132 natural, eight practical/code, 20 diagnostic, five definition-comparison, five compound, ten follow-up and 20 boundary questions. It still does not establish independent accuracy or the 60% target. Earlier numbers in this section describe the preliminary fixture and must not be compared to this revision's denominator/workload. Historical recovery remains **52/272**, with all six former losses and the three former gains preserved by focused tests. Canonical backend answers remain **30/30**, reviewed backend variations **81/90**, canonical diagnostic answers **44/44**. The final review packet contains all 75 accepted answers and blank independent-review fields. The local offline suite, six quality tests, release validators, dry embedding plan and frontend build passed; hosted CI is verified separately on the PR commit. No optional encoder was benchmarked, and no semantic-quality claim is made.

## Final bounded semantic experiment

The experiment is complete. **Measured quality fell short.** Keep the existing lexical and concept retrieval with the current sufficiency gate. The optional encoder and revised gate are available in the evaluation harness. The configured backend still uses the existing lexical policy.

### Rejection audit

The [oracle audit](phase-4-semantic-oracle.json) covers all 105 previously rejected in-scope questions. Every labelled answer ID and exact required span was present in the applicable governed reference set. All expected candidates appeared in the lexical top 12 for 102 requests. Only two requests passed the unchanged gate when supplied the expected candidate directly. Both had ambiguity under ordinary retrieval. There were 19 intent failures, 78 sufficiency failures, two ambiguity failures and six composition failures. The primary cause allocation recorded zero retrieval-only or missing-labelled-span failures. Raw queries for compounds and follow-ups are reported separately from resolved clauses. Exact reference availability is a structural check, and answers can still lack broader operational detail.

The trial gate normalizes a closed set of inflected verbs and lets an annotated source span supply a requested facet across compatible explanatory intents. It retains technical tokens, negation, version constraints and the existing evidence and policy gates. The trial recovered six complete regression answers without encoder support. It also introduced a historical ambiguity between two TypeScript candidates in a previously accepted union narrowing question. The existing gate retains all 52 historical answers. The oracle audit identified no missing labelled fact that would justify adding a corpus record before freezing the evaluation. The fresh outside-coverage questions remain examples of missing knowledge. Practical and operational comparison requests still require more precise intent and evidence coverage.

### Offline comparison

All policies were set before the new locked set ran. The 38 new questions include 30 covered cases, four routine requests outside existing coverage and four evidence, current information or clarification cases. Exact overlap with indexed FAQ and the 200 regression questions is checked by the harness. Several topics occur in both sets because they exercise the same governed corpus. Independent review remains pending. The locked fixture identity is recorded in the results.

| Policy | Regression complete, covered | Regression complete, overall routine | Regression Hit@1 / Hit@5 / Hit@12 | Regression MRR | Regression median / p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A. Existing lexical and concepts | 75/180 | 75/188 | 96.3% / 99.4% / 100% | 0.979 | 23.2 / 41.4 ms |
| B. MiniLM | 75/180 | 75/188 | 89.4% / 99.4% / 99.4% | 0.939 | 34.7 / 63.2 ms |
| C. Lexical plus MiniLM | 75/180 | 75/188 | 95.0% / 99.4% / 100% | 0.971 | 39.0 / 60.3 ms |
| D. Hybrid plus trial gate | 81/180 | 81/188 | 95.0% / 99.4% / 100% | 0.971 | 35.4 / 62.2 ms |
| E. Lexical plus trial gate | 81/180 | 81/188 | 96.3% / 99.4% / 100% | 0.979 | 10.3 / 21.4 ms |

The exact FAQ fast path applies in every configuration. Ranking metrics exclude follow-ups and multi-target queries and use the first 12 candidate ranks. The experiment measures the existing Node path with an injected ranker. B still incurs lexical candidate construction overhead. Latency is from one ordered pass, plus measured local inference for each used distinct embedding, so differences between A and E include warm-up and host variation. The stronger gate adds six answers on regression but does not justify adoption given the historical loss and locked result. No configuration produced an acceptance with a missing labelled span, wrong labelled parent, invalid citation or unexpected local route.

On the locked set, **all five policies returned 0/30 covered and 0/34 overall routine complete local answers**. All ranked the expected answer in the top five on all 28 single-target questions and scored 0.946 MRR, so ranking did not explain the abstentions. Both multi-record cases and both direct comparison requests abstained. Seven of the eight boundary routes matched the expected lane. The existing policy accepted 52/272 historical routine questions, 81/90 authored variations and 44/44 canonical diagnostics. E accepted 53 historical and 82 authored variations while losing one former historical answer. The 60% representative routine gate failed and the 90% authored variation gate passed.

All model runs used the offline guard, local-only model settings and an instrumented fetch boundary with zero attempted fetches. The offline suite also runs configured-agent tests that block provider imports and count external service calls on accepted answers. Full answers, abstention reasons, ranks, expected facts and citations are in the [evaluation](phase-4-semantic-evaluation.json). The [historical results](phase-4-semantic-historical.json) and [human review packet](phase-4-semantic-human-review.json) remain available. Automated span checks have no independent factual verdict. With zero locked acceptances, there are no locked answers to score for correctness.

### Model, preparation and deployment feasibility

The [Apache 2.0 MiniLM ONNX conversion](https://huggingface.co/Xenova/all-MiniLM-L6-v2) runs on the CPU through [Transformers.js local inference](https://huggingface.co/docs/transformers.js/custom_usage). The [upstream model card](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) documents attention-masked mean pooling, normalization and a 256-wordpiece limit. The experiment pins revision, verified model/tokenizer hashes, quantized weights, Transformers.js and dependency lock, CPU thread settings, and a release-specific embedding identity. It creates an isolated in-memory index of 1,216 normalized 384-dimensional vectors representing canonical questions, variations and separately encoded answer text. Vector storage totals 1.87 MB. The experiment imports neither the production database nor the Gemini embedding path.

On Windows with Node 24.4.1 and an i5-1135G7, the files took 23.7 MB and the isolated installed dependencies took about 392 MB on disk. Package and model load took 1.17 s, index preparation 32.2 s, and the first cold semantic answer path through release preparation, index construction and first query encoding was approximately 34.8 s before answer selection. Query encoding median/p95 was 8.3/13.0 ms. The process consumed 132.0 CPU user seconds and 3.5 system seconds across the run. Resident memory rose from 147 MB before loading to 392 MB after index construction and 397 MB after query encoding. A working-set sample during the run was 472 MB. The numbers reflect the isolated local experiment and have limited headroom against a 512 MB service budget before accounting for the rest of the app. BRAG's instance allocation and Linux workload were not measured. Render documents [idle startup and ephemeral filesystem behavior](https://render.com/docs/free) on Free instances, so a future deployment would need to provision immutable assets in its build and verify the memory and startup budget on its actual instance.

Prepare explicitly from the repository root in PowerShell. The installation and model download are separate from the offline inference run.

```powershell
$lab = Join-Path $env:TEMP 'brag-minilm-experiment'
New-Item -ItemType Directory -Force $lab | Out-Null
Copy-Item backend/experiments/encoder-runtime/package*.json -Destination $lab
npm ci --prefix $lab --no-audit --no-fund
node backend/experiments/prepareLocalSemantic.mjs $lab
node --import ./backend/test/offlineGuard.js backend/experiments/analyzeSemanticRejections.mjs
node --import ./backend/test/offlineGuard.js backend/experiments/evaluateLocalSemantic.mjs $lab docs/rag-2.0
```

Knowledge and release validation, offline regression including network-blocked configured-agent tests, and the frontend build passed locally. Hosted isolated PostgreSQL, frontend and offline checks validate the draft PR separately. **Engineering complete for the bounded experiment. Answer-quality targets not met. Experimental merge GO for the evaluation-only change. Production activation NO-GO. Independent factual review pending.** The architecture decision is based on equal complete-answer coverage with the existing gate, no added benefit over lexical for the trial gate, and meaningful encoder resource overhead.
