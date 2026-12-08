# Phase 3B: metadata intelligence and corpus identity

## Baseline, audit and scope

Started from `2de884b4b3af7423a7567cd73ee771113e566517`, the verified merge of PR #13, on `feat/rag-metadata-intelligence`. The working tree was clean. The governed source arrays still contain 88 unique parent records (44 diagnostic, 44 general), producing the reviewed 120 experimental chunks. The Phase 3A IDs, text, hashes, target 1,200 and hard maximum 2,000 characters remain unchanged. Historical Phase 3A and rag-eval artifacts are preserved.

Consumer inspection found the following compatibility constraints:

| Consumer | Existing dependency | Decision |
| --- | --- | --- |
| Legacy ingestion / keyword retrieval | Parent IDs and original source metadata | No activation or field removal |
| RRF | Merges by canonical chunk ID | Same child identity must reach both future lanes |
| normalizeChunk | Retains metadata and canonical fields | Enrichment is additive |
| isDiagnosticChunk / context assembly | Diagnostic fields and category regex | Prefer a valid explicit type with a consistency check; retain legacy fallback without one |
| Orchestrator deterministic fallback | Reads inherited content, symptoms, causes, steps and hints | Preserve full parent metadata; future activation must review fallback use separately |
| MCP knowledge search | Serializes the canonical retrieval result | No response shape change |
| Manifest | Previously hashes rendered text only | Add metadata hash only for enriched chunks; old manifests reproduce exactly |

The original category regex can classify general CORS and database concepts as diagnostic. Experimental explicit types now correct that case. The production governed records contain no explicit recordType, so their legacy classification and keyword results remain unchanged. The Phase 3A test asserting experimental classification was updated to assert the intended explicit type; historical snapshots were not rewritten.

Applicability values are inherited, not inferred. Some existing technology fields contain publisher/product labels such as `node-postgres` or `MDN`. Filters do not guess aliases or replace these with more convenient technology names. Better source tagging would require a separate governed corpus review.

## Contract and searchable projection

`chunkMetadata.js` validates the enriched JSON contract. Existing `metadata.id` remains the original record ID. Parent-level title, topic/category, original keywords, applicability, source references, verification date and diagnostic/general fields remain available. `parentMetadata()` returns the governed parent fields, including provenance. Compatibility takes priority over compact storage in this milestone.

Chunk-local fields include parentRecordId, recordType, sectionType, sectionIndex, chunkIndex, chunkCount, chunkingVersion, sourceFile, bodyStart, contentHash, metadataHash and metadataSchemaVersion (`v1`). Corpus preparation attaches corpusIdentity after hashing. No source date, applicability or reference is generated.

The separate `metadata.searchable` projection has two parts:

- `parent`: ID, title, category, type, original keywords, technology and version scope as contextual features.
- `section`: actual child-local `text` and exact whitespace-delimited `terms`, with punctuation/case preserved. These are searchable strings, not a final tokenizer, ranking algorithm or normalized vocabulary.

For split diagnostics, local search includes only the assigned structured group: symptoms/causes, investigation/evidence or fix/search. Character-range intersections use the original structured section layout and body offsets, rather than parsing diagnostic prose. This also limits fragments within an oversized section to their own text. Parent-wide prefaces and keyword suffixes are excluded from split-section search. Intact records may expose their full relevant rendering, including keywords.

Sibling symptom markers and parent-only keywords are tested not to contaminate investigation or fix projections. Full inherited arrays remain under metadata for compatibility, so a future scorer MUST select the projection explicitly rather than flatten all metadata. Exact codes such as `40P01` and API strings such as `pool.query()` survive. No new scorer is enabled.

## Hashes, manifests and fingerprint

Canonical serialization accepts finite JSON values only, sorts object keys recursively by JavaScript string ordering, and preserves array order. Metadata SHA-256 covers persisted/retrieval-relevant metadata, including parent content, projection, provenance, applicability, verification dates, source file and structural positions. Verification dates are meaningful data and are NOT excluded.

Only top-level `metadataHash`, `contentHash`, `corpusIdentity`, `generatedAt`, `preparedAt` and `indexedAt` are excluded. This avoids self-reference and declared operational timestamps. No broad date/timestamp regex is used. Nested source-reference fields remain significant. New volatile fields must be deliberately reviewed before excluding them. Ordered arrays, including investigation steps and references, retain order in the hash.

Rendered chunk text retains its separate contentHash. A source edit can change both hashes because full parent metadata is retained; a provenance-only edit changes metadataHash while preserving contentHash. Manifest comparison reports added, removed, contentChanged, metadataOnlyChanged and unchanged IDs. Content change takes precedence when both hashes change. The old `changed` property remains a compatibility alias for contentChanged. Comparing an old manifest without metadata hashes to an enriched one correctly reports metadata-only changes for equal text.

`metadataCorpus.js` provides the opt-in preparation path and deterministic manifest preview. The corpus fingerprint hashes canonical JSON containing chunking version, metadata schema version, effective options, and sorted tuples of chunk ID, content hash and metadata hash. Unknown configuration keys are rejected. Source reordering leaves identity unchanged; content, provenance or chunking options change it. The corpusIdentity field is attached afterward and excluded from per-chunk hashing.

Reviewed default fingerprint:

`c8d9a5732dcf8ddf0d3fb8dae9dd0461cdac15343de1b2e40a3683a29802d1cf`

`phase-3b-manifest.json` records that identity, versions, effective limits and sorted manifest. This is identity and integrity metadata, not proof that the underlying technical claims or a live deployment are correct.

## Parent-child index

`buildChunkIndex()` creates owned in-memory maps for chunk ID, parent ID and section type. Its API provides getChunk, getChildren, getBySection, getParent and getSiblings. Children are ordered by chunkIndex; section lookup is ordered by ID. Lookups return defensive copies. Unknown IDs return undefined or an empty list as appropriate.

Construction validates hashes, canonical IDs, parent identity, field types, provenance, versions and index bounds. It rejects duplicate IDs, missing children, inconsistent chunkCount, parent-source/content/provenance snapshots, invalid section positions and mixed corpus labels. This is a structural integrity check; without the original corpus/options, the index does not independently prove that a supplied corpus label matches the complete expected manifest. Activation must compare the entire manifest and fingerprint.

## Filtering semantics

`filterExperimentalChunks()` supports parentRecordId, recordType, category, source, technology, versionScope, sectionType and corpusIdentity. A scalar is one accepted value; an array is OR within one field. Different fields combine with AND. Unknown filter names, empty lists and invalid values fail explicitly.

Default matching is exact string equality. Optional normalized mode applies Unicode NFKC, whitespace collapse, trim and lowercase to descriptive fields. Parent and corpus IDs always remain exact. There is no stemming, alias inference, semver interpretation, range comparison or query-generated filter inference. An arbitrary version scope such as `Express 5; Express 4 needs explicit async error forwarding` remains an opaque description.

Results separate matches, unknown and mismatches. A missing value, or technology/version sentinel `unknown`, `unspecified` or `not specified`, is unknown rather than a known mismatch. The default unknown policy excludes it from matches; explicit include can retain it when no known filter fails. A known mismatch takes precedence over another unknown field. Empty criteria match all input chunks. Filtering does not mutate inputs or contact SQL. It is not wired into production retrieval.

## Evaluation readiness

The original ten fixtures remain unchanged. `metadataRelevance.json` contains 30 manually authored/reviewed queries: 25 targeted parent-label examples, two explicitly incomplete ambiguous examples and three no-relevant-record examples. Twelve queries have separately reviewed logical-section labels. They target different children of pg-001 and auth-005 and investigation/fix sections of pg-002, node-001 and redis-002. Coverage also includes error identifiers, conceptual CORS, Docker networking, TLS, Express version differences and environmental initialization.

Labels are selected from source content, not retriever results. `reviewed-target` identifies a useful target and does not assert exhaustive corpus relevance. `incomplete-ambiguous` is deliberately not a precision/recall ground truth. `reviewed-logical-section` names a parent and section type, not a blanket label for every fragment if future thresholds split that section. Unlabelled sections are marked not-labelled. Tests validate IDs/sections/rationale presence; human relevance judgments remain reviewable in the fixture file.

Mocked tests show contract, projection and fusion correctness. No semantic embedding improvement, live vector quality or improvement over historical heuristic Hit@3 is claimed.

## Measured cost

Recorded on Windows x64 (OS 10.0.26300), Node 24.4.1, Intel i5-1135G7, using an in-memory validated corpus. `phase-3b-measurements.json` contains seven samples after one warmup, environment and methodology. Preparation includes corpus validation/chunking but excludes source file IO. Size values use compact UTF-8 JSON arrays, without compression or database overhead.

| Measure | Phase 3A | Phase 3B |
| --- | ---: | ---: |
| Parents / chunks | 88 / 120 | 88 / 120 |
| Text characters / bytes | 63,754 | 63,754 |
| Serialized metadata bytes | 195,923 | 376,125 |
| Searchable projection bytes | Absent | 150,589 |
| Manifest bytes | 30,958 | 40,798 |
| Preparation median ms | 178.50 | 246.44 |
| Single lookup median ms | 0.00126 linear scan | 0.05237 indexed lookup with copy |
| Exact technology filter median ms | 0.00419 simple array filter | 0.05172 filter with outcome buckets |

Index construction median: 30.53 ms. Lookup samples perform 1,000 operations; filter samples perform 100, reporting per-operation time. Phase 3A has no equivalent integrity index or filter API; the linear comparisons do less work. Metadata and projection growth are an explicit compatibility cost. A 120-chunk microbenchmark is dominated by copies, validation, JIT and scheduling; it is not a production latency prediction or an optimization claim. Future compact parent storage requires a separately reviewed consumer migration.

## Dependencies, runtime and verification

The lockfile matches declared backend dependencies and npm ci restored 131 locked packages with `--ignore-scripts --no-audit --no-fund`. No package versions, dependencies or lockfile contents changed. The inspected direct dependency engine requirements accept local Node 24.4.1.

The repository previously declared no supported Node engine range. Phase 3A's preview-isolation test uses node:module.registerHooks, which is more restrictive than several dependency engine minimums. The documented development/test runtime for these suites is Node 24.4.1. The aggregate runner checks the API before starting and exits clearly if it is unavailable. No production engine restriction is introduced or older runtime silently claimed tested.

Run from backend:

```sh
npm run validate:knowledge
npm run test:offline
npm run test:metadata
npm run preview:metadata
npm run measure:metadata
```

The aggregate offline command includes knowledge, contract, chunking and metadata suites plus the existing mocked provider/security and reliability regressions. It launches allowlisted test scripts with a minimal environment, strips inherited credentials, disables dotenv loading, mocks generation/external MCP and blocks network entry points. Mocked regressions also block subprocess execution. Preview and metadata preparation have separate module-hook tests rejecting service imports entirely. The environment guard is a test harness defense for the inspected code paths, not a general operating-system sandbox for arbitrary untrusted tests.

| Check | Result |
| --- | --- |
| Knowledge validation | Passed, 88 unique records |
| Knowledge tests | 14 passed |
| Phase 1A contract tests | 9 passed |
| Chunking tests | 21 passed |
| Metadata tests | 32 passed |
| Aggregate deterministic tests | 76 passed, zero failed/skipped |
| Mocked provider/security suite | Passed, all six test groups |
| Mocked reliability suite | 61 passed, zero failed |
| Phase 3 integration suite under offline guard | Blocked by database_unavailable, now past the missing-dependency issue |
| Default full integration command | Not run: mixes live provider tests and database fixture writes/deletes; isolated services required |
| diff/lockfile/history checks | No lockfile, corpus, historical baseline or unrelated application changes |

The reliability suite attempts local internal-MCP SSE connections; the guard blocks them and the suite exercises fallback. Passing does not certify those integrations. Other auth/history/MCP tests insert and delete database fixtures, and diagnostic-quality tests expect real generation; they remain blocked pending separately configured isolated services. No production credentials are used to satisfy tests.

## Phase 3C activation design and remaining limits

1. Review metadata cost, actual applicability tags, section labels and scorer inputs. A future keyword scorer must select section-local projection and deliberately weight contextual parent fields; never flatten the complete inherited record.
2. Stage a complete isolated experimental corpus from this one preparation path. Both keyword and vector lanes must share the exact fingerprint, IDs, metadata version and manifest. Test identity mismatches before any retrieval, including rows left over from previous generations.
3. Validate every staged row against expected content/metadata hashes and compare added, removed, text and provenance changes. Existing queries do not filter by corpus identity, so identity fields alone do not yet isolate mixed rows. Design generation-aware selection or isolated storage in the later reviewed activation work; do not mix experimental IDs into current active rows.
4. Verify representative parent/section retrieval with authorized isolated embedding/database services. Use complete parent labels and separately reviewed fragment labels for actual ranking metrics.
5. Activate both lanes together after review. Retain the legacy manifest/corpus and configuration for a coordinated rollback of both lanes. Detect missing, stale, extra and mixed-generation rows before enabling traffic. Reconciliation/deletion requires explicit authorization and recovery data.

No ingestion, migration, schema/index change, production activation, row deletion, RRF-weight/model/dimension change or new reranking/Graph RAG was executed. Normal production records and their classification remain legacy by default. Inherited parent data still costs space and can contaminate a future scorer that ignores the projection. The fingerprint is a consistency mechanism, not an authorization control. These limitations belong in the Phase 3C review before coordinated activation.
