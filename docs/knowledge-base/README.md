# Knowledge corpus governance

BRAG curates three arrays under `backend/src/data`: `backendKnowledgeBase.json` for detailed diagnostics, `debuggingKnowledgeBase.json` for compact diagnostics, and `knowledgeBase.json` for general and BRAG-specific references. All three are validated together before ingestion or the first keyword retrieval load. No external services are used by validation.

## Schemas

Every record requires non-empty `id`, `title`, `category`, `keywords` (string array), `applicability` (`technology`, `versionScope`), `sourceReferences` (non-empty array), and `lastVerifiedAt` (real ISO calendar date).

Diagnostic records also require non-empty string arrays `symptoms`, `commonCauses`, `investigationSteps`, `codeSearchHints`, plus strings `typicalEvidence` and `typicalFix`. General records require `topic` and `content`. Evidence describes observations that could support a diagnosis, never proof that a hypothetical incident occurred.

References require `title`, `publisher`, `section`, `version`, `verifiedAt`, and either an HTTP(S) `url` or repository `path` with a full `commit`. BRAG records use category `BRAG Project` and require repository provenance. Applicability distinguishes stable principles from library-major behavior and commit-specific implementation. Reference dates record source review, not successful runtime or external-service tests. Live provider availability must be checked separately. Do not infer deployed versions from a documentation site's current-version banner.

Preserve unknown useful fields inside canonical chunk metadata. `supersedes` records deliberate consolidation; it does not delete or alias database rows automatically. General and diagnostic text uses the Phase 1A formatter; provenance stays in metadata rather than being repeated throughout the prompt.

## Identifiers and taxonomy

Preserve unique existing IDs referenced by tests. New records use descriptive subsystem prefixes, for example `frontend:effect-race` or `retrieval:empty-vector`. IDs must be globally unique across source files. Search the whole repository before a rename. Categories describe the failure domain, not a file format: node-runtime, async-concurrency, database-postgresql, database-redis, database-mongodb, authentication, middleware-errors, cors, environment-configuration, networking-microservices, frontend-react, frontend-vite, git-ci, rag-retrieval, and BRAG Project. Legacy category names remain accepted to preserve retrieval behavior.

## Verification and contribution policy

Start with a real coverage gap. Author concise original summaries with symptoms, competing causes, discriminating evidence and bounded remediation. Prefer official specifications, documentation and maintainer repositories. Recheck the cited section when changing a claim; update the verification date only after reviewing it. Review version-sensitive behavior on major dependency changes and deployment changes; review BRAG descriptions after relevant code changes. Dates alone do not certify factual accuracy.

Review suggestions from token-set overlap detection manually: common vocabulary is not enough to merge two failures. Preserve complementary details when consolidating records and record retired IDs in the quality report. Retire a record only when its useful information has a replacement or a documented reason. Keep introductory records when they support user questions, but prioritize diagnostic depth over adding definitions.

## Commands and ingestion workflow

```sh
npm run validate:knowledge --prefix backend
npm run test:knowledge --prefix backend
npm run test:rag-contract --prefix backend
node backend/src/rag/validateKnowledge.js --manifest
```

The manifest command prints the expected IDs for a read-only comparison with `SELECT id FROM knowledge_chunks`. Capture that output separately; the validator never opens a database connection. Confirm stored text, metadata and dimensions as well as IDs before scheduling any reconciliation.

The ingestion entry point first parses and validates all sources, then creates normalized chunks, then loads embedding and database services. Invalid files and duplicate IDs fail before service initialization. Ingestion remains an explicit `ingest:rag` operation requiring separate operational authorization. It upserts current IDs and performs no deletions. It was not run for this change.

## Database reconciliation

Existing databases may retain `auth-001`, `db-003`, and obsolete copies under collided IDs. Compare the expected-ID manifest and source metadata against live rows before a future ingestion. `node-001`, `async-001`, `async-002`, and `cors-001` formerly represented different entries in different files; an ID-only comparison cannot detect overwritten or silently skipped content. New normalized source IDs are `general:node-001`, `general:cors-001`, and `debugging:async-002`. The unhandled-rejection duplicate was consolidated instead of retaining `debugging:async-001`.

Any row retirement must be separately reviewed with a backup and explicit scope. This phase does not reconcile Neon, run migrations or establish live vector retrieval quality.
