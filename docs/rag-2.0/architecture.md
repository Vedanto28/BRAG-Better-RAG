# RAG 2.0 integration architecture

Implementation and activation are separate. `BRAG_RETRIEVAL_MODE` defaults to `legacy`. No deployment or production corpus change is part of this implementation. Live semantic/provider verification and independent answer review remain prerequisites for rollout; see [the final integration report](phase-3e-final-integration.md).

```mermaid
flowchart TD
  U[Authenticated chat request] --> P[Owned investigation history]
  P --> L[Capture request mode and complete generation bundle]
  L --> Legacy[Legacy hybrid retrieval]
  L --> V2[Validated immutable corpus snapshot]
  V2 --> Lex[Section-local BM25 index]
  V2 --> Vec[Isolated generation and embedding identity]
  Lex --> F[Independent lane outcomes and weighted RRF]
  Vec --> F
  F --> Rank[Deterministic reranking and soft parent diversity]
  Rank --> Select[Relevance and intent selection]
  Select --> Assemble[Bounded evidence-aware context and citation ledger]
  Legacy --> Agent[Common Mechamaru orchestrator]
  Assemble --> Agent
  Agent --> MCP[Request-scoped read-only tool registry]
  MCP --> Types[Repository / runtime / external documentation]
  Types --> Assemble
  MCP --> KB[Internal knowledge search on the pinned V2 corpus]
  KB --> Select
  Agent --> Budget[Prepare and validate each actual provider request]
  Budget --> Model[Selected generation provider]
  Model --> Citations[Citation-ID validation and evidence-presence guard]
  Citations --> Store[Owned transaction: messages and evidence JSONB]
  Store --> History[Hydrate typed citations and source spans]
  History --> UI[Existing evidence drawer and history UI]
```

`loadMetadataCorpus()` remains the authority: 88 parents, 120 chunks, section-local searchable metadata, content/metadata hashes and one deterministic corpus fingerprint. Snapshot ownership protects shared objects. The embedding identity additionally covers `gemini-embedding-001`, 768 dimensions and request semantics. Persisted candidates always undergo full hash/source/category verification; only privately owned frozen snapshot objects use the validation fast path.

The vector namespace is `brag_experimental`, selected using an explicitly authorized loopback-only database configuration. Composite `(generation_id, id)` identity prevents configuration collisions. Staging is transactional and advisory-locked; the server publishes only a completely verified generation and never stages on startup. Keyword and vector lanes share the same snapshot. Full persisted-generation validation remains enabled after measurement.

`runConfiguredAgent()` selects an integration for the existing orchestrator. There is no second production orchestrator. V2 requests own their citation ledger, conversation, evidence and tool-provider mapping. Raw tool payloads become bounded typed context, not unlimited tool-role text. Internal KB tools cannot fall through to the legacy corpus. Shadow mode generates the legacy answer once and records only the experimental retrieval comparison.

Publication swaps an entire bundle atomically. Already captured requests retain the old bundle through rollback; new V2 requests fail unavailable after rollback until a verified bundle is republished. Restart requires complete manifest verification. Current publication is process-local and the experimental connector is deliberately local-only; multi-process deployment coordination and an approved hosted staging policy are operational blockers, not silently enabled features.

The existing evidence table's JSONB stores citation maps, chunk/parent IDs, corpus/embedding identities, hashes, source references, source spans and request/message association. Curated knowledge, reported runtime observations, repository reads and documentation remain distinct. The historical storage format remains readable. Private prompts and raw request credentials are excluded. Redacted content is marked; source hashes/spans then refer to the original pre-redaction source, not a claim that the stored redacted body reconstructs those exact bytes.

All code-level citation checks are structural. Neither a valid ID nor the presence of a cited observation establishes that every natural-language claim is supported. Reviewed semantic generation and investigation evaluation is still required.
# Phase 4 local knowledge extension

An optional server-authorized branch in `configuredAgent.js` now runs before provider imports, vector publication or MCP discovery: validated `knowledgeRelease` → question analyzer → QA/BM25 index → completeness gate → source-span renderer → existing evidence persistence. Accepted answers have request-local citations and a null embedding identity. Insufficient answers abstain by default. Optional synthesis/documentation/repository escalation uses the existing orchestrator with scoped tools and no fake vector generation. Both local authorization flags and escalation default off; legacy remains the production retrieval mode. See [Phase 4 details and NO-GO gates](phase-4-knowledge-intelligence.md). The Phase 3 architecture below remains the rollback path.
