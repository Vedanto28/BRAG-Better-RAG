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
