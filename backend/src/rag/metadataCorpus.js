import { createHash } from 'node:crypto';
import { chunkCorpus, CHUNKING_VERSION, DEFAULT_CHUNK_OPTIONS, createChunkManifest } from './chunkingService.js';
import { canonicalSerialize, enrichChunkMetadata, METADATA_SCHEMA_VERSION } from './chunkMetadata.js';
import { loadKnowledgeCorpus } from './knowledgeCorpus.js';
import { fileURLToPath } from 'node:url';

export function prepareMetadataCorpus(sources, options = {}) {
  const effectiveOptions = { ...DEFAULT_CHUNK_OPTIONS, ...options };
  if (Object.keys(effectiveOptions).some(key => !Object.hasOwn(DEFAULT_CHUNK_OPTIONS, key))) throw new Error('Unknown chunking option');
  const chunks = enrichChunkMetadata(chunkCorpus(sources, effectiveOptions));
  const manifest = createChunkManifest(chunks);
  const identityInput = { chunkingVersion: CHUNKING_VERSION, metadataSchemaVersion: METADATA_SCHEMA_VERSION,
    options: effectiveOptions, chunks: manifest.map(({ id, contentHash, metadataHash }) => ({ id, contentHash, metadataHash })) };
  const corpusIdentity = createHash('sha256').update(canonicalSerialize(identityInput)).digest('hex');
  return { corpusIdentity, chunkingVersion: CHUNKING_VERSION, metadataSchemaVersion: METADATA_SCHEMA_VERSION,
    options: effectiveOptions, manifest,
    chunks: chunks.map(chunk => ({ ...chunk, metadata: { ...chunk.metadata, corpusIdentity } })) };
}

export async function loadMetadataCorpus({ dataDir, options } = {}) {
  const { sources } = await loadKnowledgeCorpus(dataDir);
  return prepareMetadataCorpus(sources, options);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { chunks, ...manifest } = await loadMetadataCorpus();
    console.log(JSON.stringify(manifest, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
