import { createHash } from 'node:crypto';
import { loadMetadataCorpus } from './metadataCorpus.js';
import { canonicalSerialize, validateChunkMetadata } from './chunkMetadata.js';
import { createChunkManifest } from './chunkingService.js';
import { buildChunkIndex } from './chunkIndex.js';
import { buildLexicalIndex } from './lexicalRetrieval.js';
const validatedSnapshots = new WeakSet();
export function assertRetrievalSnapshot(snapshot) {
  if (!validatedSnapshots.has(snapshot)) throw retrievalError('invalid_snapshot');
  return snapshot;
}

export const sha256 = value => createHash('sha256').update(typeof value === 'string' ? value : canonicalSerialize(value)).digest('hex');
export const retrievalError = code => Object.assign(new Error(code), { code });
export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
}
export function assertCandidate(snapshot, chunk) {
  const owned = snapshot.getChunk(chunk?.id);
  // Only the privately branded snapshot's deeply frozen metadata may skip rehashing.
  // Persisted JSON and externally constructed metadata always take the full validation path.
  if (validatedSnapshots.has(snapshot) && owned && chunk.metadata === owned.metadata &&
      chunk.chunk_text === owned.chunk_text && chunk.category === owned.category && chunk.source === owned.source) return owned;
  try { validateChunkMetadata(chunk); } catch { throw retrievalError('invalid_candidate'); }
  const expected = snapshot.getChunk(chunk.id);
  if (!expected || chunk.metadata.corpusIdentity !== snapshot.corpusIdentity || chunk.source !== expected.source ||
      chunk.category !== expected.category || chunk.chunk_text !== expected.chunk_text ||
      chunk.metadata.contentHash !== expected.metadata.contentHash || chunk.metadata.metadataHash !== expected.metadata.metadataHash) throw retrievalError('corpus_mismatch');
  return expected;
}

// The authority must come from loadMetadataCorpus, never a vector response or DB label.
export function buildRetrievalSnapshot(authority, candidate = authority) {
  try {
    const actualManifest = createChunkManifest(authority.chunks);
    if (canonicalSerialize(actualManifest) !== canonicalSerialize(authority.manifest)) throw new Error();
    const identity = sha256({ chunkingVersion: authority.chunkingVersion, metadataSchemaVersion: authority.metadataSchemaVersion,
      options: authority.options, chunks: actualManifest.map(({ id, contentHash, metadataHash }) => ({ id, contentHash, metadataHash })) });
    if (identity !== authority.corpusIdentity || !authority.chunks.length) throw new Error();
    authority.chunks.forEach(chunk => { validateChunkMetadata(chunk); if (chunk.metadata.corpusIdentity !== identity) throw new Error(); });
    buildChunkIndex(authority.chunks);
    if (candidate.corpusIdentity !== identity || canonicalSerialize(candidate.options) !== canonicalSerialize(authority.options) ||
        candidate.chunkingVersion !== authority.chunkingVersion || candidate.metadataSchemaVersion !== authority.metadataSchemaVersion ||
        canonicalSerialize(candidate.manifest) !== canonicalSerialize(authority.manifest) || candidate.chunks.length !== authority.chunks.length) throw new Error();
    const owned = deepFreeze(structuredClone(authority));
    const byId = new Map(owned.chunks.map(chunk => [chunk.id, chunk]));
    const snapshot = { ...owned, getChunk: id => byId.get(id), index: Object.freeze(buildChunkIndex(owned.chunks)),
      lexical: buildLexicalIndex(owned.chunks) };
    const seen = new Set();
    for (const chunk of candidate.chunks) { assertCandidate(snapshot, chunk); if (seen.has(chunk.id)) throw new Error(); seen.add(chunk.id); }
    validatedSnapshots.add(snapshot);
    return Object.freeze(snapshot);
  } catch { throw retrievalError('invalid_snapshot'); }
}

export function createSnapshotLoader({ load = loadMetadataCorpus, ...options } = {}) {
  let prepared;
  return () => {
    if (!prepared) prepared = Promise.resolve().then(() => load(options)).then(corpus => buildRetrievalSnapshot(corpus)).catch(error => { prepared = undefined; throw error; });
    return prepared;
  };
}
