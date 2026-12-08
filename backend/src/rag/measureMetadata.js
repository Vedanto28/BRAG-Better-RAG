import { performance } from 'node:perf_hooks';
import { cpus, release } from 'node:os';
import { loadKnowledgeCorpus } from './knowledgeCorpus.js';
import { chunkCorpus, createChunkManifest } from './chunkingService.js';
import { prepareMetadataCorpus } from './metadataCorpus.js';
import { buildChunkIndex } from './chunkIndex.js';
import { filterExperimentalChunks } from './metadataFilters.js';

const { sources } = await loadKnowledgeCorpus();
const before = chunkCorpus(sources), after = prepareMetadataCorpus(sources);
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const size = chunks => ({ parents: new Set(chunks.map(c => c.metadata.parentRecordId)).size,
  chunks: chunks.length, textCharacters: chunks.reduce((n, c) => n + c.chunk_text.length, 0),
  textBytes: chunks.reduce((n, c) => n + Buffer.byteLength(c.chunk_text, 'utf8'), 0),
  serializedMetadataBytes: bytes(chunks.map(c => c.metadata)),
  searchableProjectionBytes: chunks[0]?.metadata.searchable ? bytes(chunks.map(c => c.metadata.searchable)) : 0,
  manifestBytes: bytes(createChunkManifest(chunks)) });
function measure(fn, iterations = 1) {
  fn(); // one unreported warmup
  const samples = [];
  for (let run = 0; run < 7; run++) {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) fn(i);
    samples.push((performance.now() - start) / iterations);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return { unit: 'milliseconds per operation', iterationsPerSample: iterations,
    samples, min: sorted[0], median: sorted[3], max: sorted[6] };
}
const index = buildChunkIndex(after.chunks);
const technology = before[0].metadata.applicability.technology;
console.log(JSON.stringify({ environment: { node: process.version, platform: process.platform,
  arch: process.arch, osRelease: release(), cpu: cpus()[0]?.model }, corpusIdentity: after.corpusIdentity,
  options: after.options, before: size(before), after: size(after.chunks),
  timings: {
    phase3aPreparation: measure(() => chunkCorpus(sources)),
    phase3bPreparation: measure(() => prepareMetadataCorpus(sources)),
    indexBuild: measure(() => buildChunkIndex(after.chunks)),
    phase3aLinearLookup: measure(i => before.find(c => c.id === before[(i || 0) % before.length].id), 1000),
    phase3bIndexLookupWithCopy: measure(i => index.getChunk(after.chunks[(i || 0) % after.chunks.length].id), 1000),
    phase3aExactFilter: measure(() => before.filter(c => c.metadata.applicability.technology === technology), 100),
    phase3bExactFilterWithBuckets: measure(() => filterExperimentalChunks(after.chunks, { technology }), 100)
  }, limitations: ['Warm filesystem/in-memory corpus; source IO excluded from preparation timings.',
    'Single process and machine, seven samples after one warmup; timings are observations, not performance gates.',
    'Phase 3A has no searchable projection, integrity index or filter API; linear baselines do less work.',
    'Index lookup defensively copies metadata, so tiny-corpus linear lookup can be faster.',
    'JSON sizes are compact UTF-8 serializations of arrays, without compression or database overhead.'] }, null, 2));
