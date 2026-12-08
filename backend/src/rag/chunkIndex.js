import { validateChunkMetadata, canonicalSerialize, parentMetadata } from './chunkMetadata.js';

export function buildChunkIndex(chunks) {
  const byId = new Map(), byParent = new Map(), bySection = new Map();
  // Own the indexed snapshot so callers cannot mutate the index through input objects.
  for (const input of chunks) {
    const chunk = structuredClone(input);
    validateChunkMetadata(chunk);
    if (byId.has(chunk.id)) throw new Error(`Duplicate chunk ID: ${chunk.id}`);
    byId.set(chunk.id, chunk);
    const m = chunk.metadata;
    if (!byParent.has(m.parentRecordId)) byParent.set(m.parentRecordId, []);
    byParent.get(m.parentRecordId).push(chunk);
    if (!bySection.has(m.sectionType)) bySection.set(m.sectionType, []);
    bySection.get(m.sectionType).push(chunk);
  }
  const identities = new Set(chunks.map(c => c.metadata.corpusIdentity || null));
  if (identities.size > 1) throw new Error('Mixed corpus identities');
  for (const [id, children] of byParent) {
    children.sort((a, b) => a.metadata.chunkIndex - b.metadata.chunkIndex);
    const first = children[0].metadata;
    const localCounts = new Map();
    for (const [index, chunk] of children.entries()) {
      const m = chunk.metadata;
      if (m.chunkCount !== children.length || m.chunkIndex !== index || chunk.source !== children[0].source || canonicalSerialize(parentMetadata(m)) !== canonicalSerialize(parentMetadata(first))) throw new Error(`Inconsistent parent relationships: ${id}`);
      const sectionIndex = localCounts.get(m.sectionType) || 0;
      if (m.sectionIndex !== sectionIndex) throw new Error(`Invalid section index: ${chunk.id}`);
      localCounts.set(m.sectionType, sectionIndex + 1);
    }
  }
  const copy = value => value === undefined ? undefined : structuredClone(value);
  return {
    getChunk: id => copy(byId.get(id)),
    getChildren: id => copy(byParent.get(id) || []),
    getBySection: section => copy((bySection.get(section) || []).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    getParent: id => byId.has(id) ? parentMetadata(byId.get(id).metadata) : undefined,
    getSiblings: id => { const chunk = byId.get(id); return chunk ? copy(byParent.get(chunk.metadata.parentRecordId).filter(c => c.id !== id)) : []; }
  };
}
