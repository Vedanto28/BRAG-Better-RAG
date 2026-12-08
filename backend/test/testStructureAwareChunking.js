import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadKnowledgeCorpus, prepareKnowledgeIngestion, knowledgeFiles } from '../src/rag/knowledgeCorpus.js';
import { chunkCorpus, chunkRecord, chunkId, logicalSections, splitSection, createChunkManifest, compareChunkManifests } from '../src/rag/chunkingService.js';
import { previewChunks } from '../src/rag/previewChunks.js';
import { normalizeChunk, isDiagnosticChunk, attachRetrievedContext } from '../src/services/retrievalContract.js';
import { buildRetrievalResult, fuseHybridResults } from '../src/services/retrievalEngine.js';
import { retrieveKeywordContext } from '../src/services/keywordRagService.js';
import { runIngestion } from '../src/rag/ingest.js';

const { sources } = await loadKnowledgeCorpus();
const records = knowledgeFiles.flatMap(source => sources[source]);
const chunks = chunkCorpus(sources);
const baseline = JSON.parse(await readFile(new URL('../../docs/rag-2.0/phase-3a-baseline.json', import.meta.url)));
const relevance = JSON.parse(await readFile(new URL('./fixtures/chunkingRelevance.json', import.meta.url)));
const bodies = children => children.map(c => c.chunk_text.slice(c.metadata.bodyStart)).join('');

test('all 88 governed records represented, including 44 diagnostics', () => {
  assert.equal(records.length, 88);
  assert.equal(records.filter(r => Array.isArray(r.symptoms)).length, 44);
  assert.equal(new Set(chunks.map(c => c.metadata.parentRecordId)).size, 88);
});
test('compact general record stays intact; large general content splits at paragraphs', () => {
  const record = sources['knowledgeBase.json'][0];
  assert.equal(chunkRecord(record, 'fixture').length, 1);
  const paragraphs = Array.from({ length: 9 }, (_, i) => `Paragraph ${i} ${'word '.repeat(140)}`);
  const children = chunkRecord({ ...record, content: paragraphs.join('\n\n') }, 'fixture');
  assert.ok(children.length > 1);
  for (const paragraph of paragraphs) assert.ok(children.some(c => c.chunk_text.includes(paragraph)));
});
test('diagnostic groups pair symptoms/causes, investigation/evidence and fix/search', () => {
  const record = sources[knowledgeFiles[0]].find(r => r.id === 'auth-005');
  const sections = logicalSections(record);
  assert.deepEqual(sections.map(s => s.sectionType), ['symptoms-causes', 'investigation-evidence', 'fix-search']);
  assert.ok(sections[1].text.includes(record.typicalEvidence));
  assert.ok(sections[1].text.indexOf(record.investigationSteps[0]) < sections[1].text.indexOf(record.investigationSteps[1]));
  assert.deepEqual(chunkRecord(record, 'fixture').map(c => c.metadata.sectionType), sections.map(s => s.sectionType));
});
test('compact diagnostics avoid fragmentation', () => {
  const record = sources[knowledgeFiles[1]][0];
  assert.equal(chunkRecord(record, 'fixture').length, 1);
});
test('IDs are unique and encode colon-bearing and separator-bearing parents safely', () => {
  assert.equal(new Set(chunks.map(c => c.id)).size, chunks.length);
  const ids = ['a:b', 'a::v1::record::0', 'a%3Ab', 'α:β'].map(id => chunkId(id, 'record', 0));
  assert.equal(new Set(ids).size, ids.length);
});
test('repeated runs produce identical text, metadata, hashes and manifest', () => assert.deepEqual(chunkCorpus(sources), chunks));
test('preview reproduces the reviewed manifest and explicit legacy ID comparison', async () => {
  const saved = JSON.parse(await readFile(new URL('../../docs/rag-2.0/phase-3a-manifest.json', import.meta.url)));
  const report = await previewChunks();
  assert.deepEqual(report.manifest, saved.manifest);
  assert.equal(report.idComparison.sharedIds.length, 0);
  assert.equal(report.idComparison.addedIds.length, chunks.length);
  assert.equal(report.legacyIdsRequiringReconciliation.length, 88);
});
test('reordering corpus does not change chunk identities or manifest', () => {
  const reversed = Object.fromEntries(Object.entries(sources).map(([source, rows]) => [source, [...rows].reverse()]));
  assert.deepEqual(createChunkManifest(chunkCorpus(reversed)), createChunkManifest(chunks));
});
test('unrelated addition does not alter existing IDs', () => {
  const modified = structuredClone(sources);
  modified[knowledgeFiles[2]].push({ ...structuredClone(modified[knowledgeFiles[2]][0]), id: 'fixture:new-record' });
  const additions = chunkCorpus(modified).filter(c => c.metadata.parentRecordId !== 'fixture:new-record');
  assert.deepEqual(additions, chunks);
});
test('parent identity, indexes and provenance are retained additively', () => {
  for (const record of records) {
    const children = chunks.filter(c => c.metadata.parentRecordId === record.id);
    for (const [index, child] of children.entries()) {
      assert.equal(child.metadata.id, record.id);
      assert.equal(child.metadata.chunkIndex, index);
      assert.equal(child.metadata.chunkCount, children.length);
      for (const field of ['title', 'keywords', 'applicability', 'sourceReferences', 'lastVerifiedAt']) assert.deepEqual(child.metadata[field], record[field]);
    }
  }
});
test('chunk generation never mutates source records or nested metadata', () => {
  const original = structuredClone(sources);
  const generated = chunkCorpus(sources);
  generated[0].metadata.keywords.push('fixture-mutation');
  assert.deepEqual(sources, original);
});
test('every substantive source field survives without silent truncation', () => {
  for (const record of records) {
    const body = bodies(chunks.filter(c => c.metadata.parentRecordId === record.id));
    for (const field of ['title', 'topic', 'category', 'content', 'symptoms', 'commonCauses', 'investigationSteps', 'typicalEvidence', 'typicalFix', 'codeSearchHints', 'keywords']) {
      if (record[field]) for (const value of Array.isArray(record[field]) ? record[field] : [record[field]]) assert.ok(body.includes(value), `${record.id}: missing ${field}`);
    }
  }
});
test('hard maximum includes headers on real corpus and oversized fields', () => {
  assert.ok(chunks.every(c => c.chunk_text.length <= 2000));
  const record = structuredClone(sources[knowledgeFiles[0]][0]);
  record.investigationSteps = ['before', 'identifier'.repeat(800), 'after'];
  record.typicalEvidence = 'evidence '.repeat(1100);
  const children = chunkRecord(record, 'fixture', { targetChars: 300, maxChars: 500 });
  assert.ok(children.every(c => c.chunk_text.length <= 500));
  assert.ok(bodies(children).includes(record.investigationSteps.join('\n')));
  assert.ok(bodies(children).includes(record.typicalEvidence));
});
test('fallback splitting is lossless for paragraphs, code, long tokens and Unicode', () => {
  const code = '```js\nconst API_URL = "example";\n```\n';
  const text = 'preface\n\n' + code + 'end '.repeat(120);
  const pieces = splitSection(text, 100, 160);
  assert.equal(pieces.join(''), text);
  assert.ok(pieces.some(piece => piece.includes(code)));
  const huge = '😀technical_identifier'.repeat(500);
  const fragments = splitSection(huge, 101, 150);
  assert.equal(fragments.join(''), huge);
  assert.ok(fragments.every(piece => piece.length <= 150));
});
test('canonical normalization, classification and prompt assembly accept experimental chunks', () => {
  for (const child of chunks) {
    assert.deepEqual(normalizeChunk(child), child);
    const original = records.find(r => r.id === child.metadata.parentRecordId);
    const legacyClassification = isDiagnosticChunk(normalizeChunk(original));
    assert.equal(isDiagnosticChunk(child), legacyClassification);
  }
  const result = buildRetrievalResult({ keywordMatches: [chunks[0]], limit: 1 });
  const prompt = attachRetrievedContext('Base', result);
  assert.ok(prompt.includes(chunks[0].chunk_text));
  assert.ok(!prompt.includes('undefined'));
});
test('malformed corpus fails before ingestion service loading', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'brag-chunk-fixture-'));
  try {
    for (const file of knowledgeFiles) await writeFile(path.join(dir, file), file === knowledgeFiles[0] ? '{broken' : JSON.stringify(sources[file]));
    let loaded = false;
    await assert.rejects(runIngestion({ dataDir: dir, loadServices: async () => { loaded = true; } }), /parse JSON/);
    assert.equal(loaded, false);
    await assert.rejects(previewChunks({ dataDir: dir }), /parse JSON/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('preview succeeds with network, provider, DB and subprocess imports forbidden', () => {
  const url = new URL('../src/rag/previewChunks.js', import.meta.url).href;
  const code = `import {registerHooks} from 'node:module';
    registerHooks({resolve(s,c,next){if(/^(node:)?(http|https|net|tls|dns|child_process)$/.test(s)||/embeddingService|connection\\.js|dotenv|^pg$|generative-ai/.test(s))throw Error('External import denied: '+s);return next(s,c);}});
    const {previewChunks}=await import(${JSON.stringify(url)}); const report=await previewChunks();
    if(report.recordCount!==88||report.oversized.length||report.missingProvenance.length||report.duplicateIds)throw Error('Invalid preview');`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
});
test('legacy ingestion count, text distribution and keyword defaults unchanged', async () => {
  const legacy = await prepareKnowledgeIngestion();
  assert.equal(legacy.length, baseline.chunkCount);
  assert.equal(legacy.reduce((sum, item) => sum + item.text.length, 0), baseline.totalCharacters);
  for (const query of baseline.queries) assert.deepEqual((await retrieveKeywordContext(query.query)).chunks.map(c => c.id), query.ids);
});
test('experimental vector and keyword fixtures fuse by the same shared chunk ID', () => {
  const child = chunks[0];
  const fused = fuseHybridResults([child], [structuredClone(child)], 3);
  assert.equal(fused.length, 1);
  assert.equal(fused[0].id, child.id);
  assert.ok(fused[0].fusedScore > 1.2 / 61);
});
test('content edits preserve section ID and manifest tracks changes and removals', () => {
  const original = sources[knowledgeFiles[2]][0];
  const first = chunkRecord(original, 'fixture');
  const next = chunkRecord({ ...original, content: original.content + ' Additional detail.' }, 'fixture');
  assert.equal(next[0].id, first[0].id);
  const diff = compareChunkManifests(createChunkManifest(first), createChunkManifest(next));
  assert.deepEqual(diff.changed, [first[0].id]);
  assert.deepEqual(compareChunkManifests(createChunkManifest(first), []).removed, [first[0].id]);
});
test('duplicate parent input rejected and relevance labels refer to real parents', () => {
  const invalid = structuredClone(sources);
  invalid[knowledgeFiles[0]].push(invalid[knowledgeFiles[0]][0]);
  assert.throws(() => chunkCorpus(invalid), /duplicate ID/);
  for (const row of relevance) {
    assert.ok(row.rationale.length > 20);
    for (const id of row.relevantParentIds) assert.ok(records.some(record => record.id === id));
  }
  assert.ok(relevance.some(row => row.relevantParentIds.length === 0));
});
