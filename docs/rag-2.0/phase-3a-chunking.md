# Phase 3A: deterministic structured chunking

## Starting point and repository audit

Started from `4c113c67801613e48f4515cb651235998e8adda5`, the verified merge of PR #12, on `feat/rag-structure-aware-chunking`. The merge is an ancestor of the fetched main and the working tree was clean. The governed arrays contain 23 backend diagnostics, 21 compact diagnostics, and 44 general records: 88 records and globally unique parent IDs. No corpus contents or IDs change in this milestone.

Legacy ingestion validates the three arrays, formats one item per record and then loads embedding/database services. Keyword retrieval scores those original records and returns their IDs; vector retrieval reads record IDs from `knowledge_chunks`. RRF merges by `chunk.id` using existing weights. The orchestrator consumes the canonical context strings. Activating section IDs in just one lane would break that identity alignment.

## Experimental preparation path

`chunkingService.js` is a pure ESM module using built-in SHA-256 and the existing offline validator. `prepareExperimentalChunks()` in `previewChunks.js` is the shared opt-in preparation path for future keyword indexing and vector ingestion. No active ingestion or retrieval consumer calls it in this milestone. Existing production code, formatting and retrieval defaults are unchanged.

The target is 1,200 JavaScript string characters and the hard limit is 2,000 including headers. These are UTF-16 code-unit lengths, not tokens. A compact record stays intact when its complete experimental rendering fits the target. Larger diagnostics use three field groups: symptoms/causes, investigation/evidence, fix/search. Investigation-step order is retained. Each chunk is explicitly a diagnostic hypothesis or general reference. Keywords are represented in the text and all original source metadata is retained.

Long general content uses paragraph and heading boundaries outside fenced code first, then line and whitespace boundaries. Oversized sections are losslessly sliced; concatenating bodies reconstructs all substantive fields. A code block that fits the available hard budget is preserved where possible. A block, identifier or single word longer than the budget must be split; no content is silently truncated. Such pathological fragments are not guaranteed independently executable code. Very long titles move into the body while a short repeated reference header preserves the hard budget.

The target is provisional: groups can exceed it up to the hard limit to avoid fragmenting a coherent section. There is no overlap added to body text, though titles are repeated for context. This is a foundation for later evaluation, not proof the chosen size is optimal.

## Identity and metadata

IDs are `<base64url(UTF-8 parentRecordId)>::v1::<sectionType>::<sectionIndex>`. Base64url cannot contain the separator, so colon-bearing parent IDs remain distinct. IDs are independent of corpus order and unrelated record additions. A normal content edit within the same logical section retains its ID while SHA-256 `contentHash` changes.

Threshold crossings from intact `record` to section groups, section removal, or changed split boundaries can add/remove children or move text between indexed parts. Those changes require manifest comparison and potentially a new version when the algorithm changes. `compareChunkManifests()` returns added, removed and content-changed IDs. Hashes describe rendered text, not verification of technical claims. Provenance-only changes remain visible through metadata review and do not necessarily change the text hash.

Canonical fields remain `id`, `chunk_text`, `category`, `source`, `metadata`. Additive metadata contains `parentRecordId`, `recordType`, `sectionType`, `sectionIndex`, `chunkIndex`, `chunkCount`, `chunkingVersion`, `contentHash` and `bodyStart` (offset used to reconstruct bodies without repeated headers). `metadata.id` remains the original governed record ID. Title, keywords, applicability, source references and verification dates are copied rather than invented. Nested metadata is cloned so downstream mutation cannot alter the source.

The existing category-based `isDiagnosticChunk()` heuristic is preserved: some general technical categories, such as general CORS, may be classified as diagnostic context. Tests verify compatibility with the legacy classification; this milestone does not change that routing heuristic.

## Baseline and actual measurements

The baseline was captured before chunk generation changed. `phase-3a-baseline.json` includes every parent ID, source, formatted length, representative keyword results and the starting commit. `phase-3a-manifest.json` captures the complete deterministic preview, parent-to-child mappings and hashes.

| Measure | Legacy record formatting | Experimental v1 |
| --- | ---: | ---: |
| Parents represented | 88 | 88 |
| Chunks | 88 | 120 |
| Minimum characters | 226 | 259 |
| Median characters | 544.5 | 475 |
| Average characters | 611.42 | 531.28 |
| Maximum characters | 1,611 | 1,187 |
| Total formatted characters | 53,805 | 63,754 |

The largest legacy item is `auth-005`. Experimental output has 55 backend-source chunks, 21 compact-diagnostic-source chunks, and 44 general-source chunks. There are 72 intact records and 16 each of symptoms/causes, investigation/evidence and fix/search sections. There are zero oversized chunks, duplicate IDs or missing provenance entries. Metadata duplication is additional storage overhead beyond these text totals.

The extra 9,949 text characters come from repeated context and explicit keywords/field formatting. The lower maximum length is useful for a controlled chunking experiment, but neither the higher chunk count nor lower average proves improved retrieval. All existing corpus items already fit the 2,000-character hard maximum; the 1,200-character target drives the experimental sectioning.

For `pg-001`, representative children are:

| Child ID | Logical group | Characters |
| --- | --- | ---: |
| `cGctMDAx::v1::symptoms-causes::0` | Symptoms and competing pool-exhaustion causes | 796 |
| `cGctMDAx::v1::investigation-evidence::0` | Ordered inspection steps and typical evidence | 643 |
| `cGctMDAx::v1::fix-search::0` | Bounded remediation guidance and search hints | 477 |

The investigation child begins with `Diagnostic hypothesis: PostgreSQL Connection Pool Exhaustion & Client Timeout` and retains the actual `pg_stat_activity` inspection step. It makes no assertion that a production database was inspected.

## Retrieval fixtures and evaluation limits

`backend/test/fixtures/chunkingRelevance.json` contains ten manually authored parent-label fixtures with rationales: exact error strings, conceptual questions, diagnostic questions, project knowledge, an ambiguous timeout query and two irrelevant queries. Labels were chosen from record content, independently of keyword rankings. Ambiguous-query labels are plausible evidence-bearing records rather than one asserted root cause; the small set is not an exhaustive relevance benchmark.

The frozen keyword results are checked against current defaults. Exact queries `SQLSTATE 40P01`, `PayloadTooLargeError` and `EADDRINUSE` retrieve their expected primary parents. Broad queries can contain noise (for example, cache vocabulary retrieves CI cache drift). Irrelevant-query results are recorded separately and are empty for the two examples. Future experiments should compare parent IDs after deduplicating children, then use separately reviewed section labels for chunk-level metrics. No section-level ground truth is asserted here, and no experimental vector or keyword ranking is activated.

Historical `docs/rag-eval` artifacts remain untouched. Their heuristic 84.6% Hit@3 is not ground truth and is not used as an improvement claim. Fixture fusion tests establish shared-ID correctness, not semantic embedding quality, ranking quality, citation accuracy or live vector health.

## Safe transition and rollback (future work only)

1. Review parent-level evaluation and add genuine section relevance labels before selecting final limits or a new chunking version.
2. Build both future lanes from the same validated experimental preparation path and version/options. Assert identical IDs and content hashes before any activation. Do not infer keyword child identity from raw parent-level metadata.
3. In a separately authorized isolated environment, compare the legacy IDs, current live IDs and experimental manifest. The preview lists every legacy record ID that would require reconciliation because experimental IDs use a distinct namespace. Already-stale IDs from earlier governance changes still need a live comparison.
4. Stage a complete vector corpus and matching keyword index, verify counts, hashes, dimensions and representative retrieval, then activate both lanes together. The existing schema/index/model need no modification in this phase. Keep old data and a versioned manifest for rollback; mixed old/new rows must not be allowed to pollute retrieval.
5. Roll back both lanes to the saved record-level corpus and configuration together. Retire stale rows only after a reviewed reconciliation plan, backups and explicit operational authorization. No automatic row deletion is included.

There is deliberately no production flag in Phase 3A: a flag enabling only experimental ingestion would be unsafe while keyword retrieval remains record-based. Shared preparation is available to future callers; rollout wiring and retrieval policy belong to a later reviewed milestone.

## Verification

Commands run from `backend`:

| Command | Result |
| --- | --- |
| `npm run validate:knowledge` | Passed, 88 unique records |
| `npm run test:knowledge` | 14 passed |
| `npm run test:rag-contract` | 9 passed |
| `npm run test:chunking` | 21 passed |
| `npm run preview:chunks` | Passed, local deterministic manifest |
| `npm run test:phase3` | Blocked before tests by missing local `dotenv` |
| `npm test` | Blocked before tests by missing local `dotenv` |

The preview isolation test denies networking, provider, database and subprocess imports through a Node module hook. Invalid fixture input fails before external-service loading. Tests check lossless content, source immutability, identity stability, provenance, hard bounds, matching fixture-lane fusion and unchanged legacy keyword results. No existing test was skipped and no external test was reported as passed. Dependencies were not installed to bypass blockers.

No ingestion of the governed corpus, embedding call, SQL operation, migration or production configuration change was performed. Ingestion was invoked only with intentionally malformed temporary fixtures and an injected service-loading sentinel that was confirmed never called. Full integration testing must wait for safe local dependencies and an isolated database; production credentials must not be used to make it pass.

Phase 3B remains separate: evaluate the size tradeoff, metadata cost, candidate diversity and parent/section relevance, then design consistent lane activation and authorized reconciliation. Graph RAG, new rerankers and changes to RRF weights, thresholds, the embedding model or 768 dimensions are outside Phase 3A.
