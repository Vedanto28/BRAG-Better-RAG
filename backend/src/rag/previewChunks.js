import { fileURLToPath } from 'node:url';
import { loadKnowledgeCorpus } from './knowledgeCorpus.js';
import { chunkCorpus, chunkStatistics, createChunkManifest, DEFAULT_CHUNK_OPTIONS, CHUNKING_VERSION } from './chunkingService.js';

// Shared opt-in preparation path for future ingestion AND keyword indexing. No activation flag.
export async function prepareExperimentalChunks({ dataDir, options } = {}) {
  const { sources } = await loadKnowledgeCorpus(dataDir);
  return chunkCorpus(sources, options);
}

export async function previewChunks({ dataDir, options = {} } = {}) {
  const chunks = await prepareExperimentalChunks({ dataDir, options });
  const maxChars = options.maxChars ?? DEFAULT_CHUNK_OPTIONS.maxChars;
  const parents = Object.create(null), countsBySource = Object.create(null), countsBySection = Object.create(null);
  for (const chunk of chunks) {
    (parents[chunk.metadata.parentRecordId] ||= []).push(chunk.id);
    countsBySource[chunk.source] = (countsBySource[chunk.source] || 0) + 1;
    countsBySection[chunk.metadata.sectionType] = (countsBySection[chunk.metadata.sectionType] || 0) + 1;
  }
  const experimentalIds = new Set(chunks.map(chunk => chunk.id));
  const legacyIds = Object.keys(parents).sort();
  return { experimental: true, chunkingVersion: CHUNKING_VERSION,
    limits: { ...DEFAULT_CHUNK_OPTIONS, ...options },
    recordCount: Object.keys(parents).length, ...chunkStatistics(chunks),
    countsBySource, countsBySection, oversized: chunks.filter(c => c.chunk_text.length > maxChars).map(c => c.id),
    missingProvenance: chunks.filter(c => !c.metadata.sourceReferences?.length).map(c => c.id),
    duplicateIds: chunks.length - new Set(chunks.map(c => c.id)).size,
    parentToChildren: parents,
    legacyIdsRequiringReconciliation: legacyIds.filter(id => !experimentalIds.has(id)),
    idComparison: { legacyCount: legacyIds.length, experimentalCount: experimentalIds.size,
      sharedIds: legacyIds.filter(id => experimentalIds.has(id)),
      addedIds: [...experimentalIds].filter(id => !legacyIds.includes(id)).sort() },
    manifest: createChunkManifest(chunks) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await previewChunks(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
