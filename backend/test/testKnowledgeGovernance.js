import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { knowledgeFiles, loadKnowledgeCorpus, validateCorpus, prepareKnowledgeIngestion } from '../src/rag/knowledgeCorpus.js';
import { normalizeChunk } from '../src/services/retrievalContract.js';
import { runIngestion } from '../src/rag/ingest.js';

const corpus = (await loadKnowledgeCorpus()).sources;
const fixture = () => structuredClone(corpus);
test('valid corpus accepted', () => assert.equal(validateCorpus(fixture()).errors.length, 0));
for (const [name, mutate, message] of [
  ['duplicate ID', c => c[knowledgeFiles[1]][0].id = c[knowledgeFiles[0]][0].id, /duplicate ID/],
  ['missing required field', c => delete c[knowledgeFiles[0]][0].title, /title/],
  ['invalid source URL', c => c[knowledgeFiles[0]][0].sourceReferences[0].url = 'file:///secret', /HTTP/],
  ['incorrect field type', c => c[knowledgeFiles[0]][0].symptoms = 'timeout', /symptoms/],
  ['missing diagnostic evidence', c => delete c[knowledgeFiles[0]][0].typicalEvidence, /typicalEvidence/],
  ['stale architecture', c => c[knowledgeFiles[2]][0].content = 'BRAG has no vector embeddings.', /stale BRAG/],
  ['invalid date', c => c[knowledgeFiles[0]][0].lastVerifiedAt = '2026-02-30', /lastVerifiedAt/],
  ['invalid applicability', c => c[knowledgeFiles[0]][0].applicability = {}, /applicability/],
  ['invalid top level', c => c[knowledgeFiles[1]] = {}, /non-empty array/]
]) test(`${name} rejected with actionable error`, () => {
  const sources = fixture(); mutate(sources);
  assert.match(validateCorpus(sources).errors.join('\n'), message);
});
test('malformed JSON rejected and ingestion fails before loading any external services', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'brag-knowledge-test-'));
  try {
    for (const file of knowledgeFiles) await writeFile(path.join(dir, file), JSON.stringify(corpus[file]));
    await writeFile(path.join(dir, knowledgeFiles[0]), '{bad');
    let loaded = false;
    await assert.rejects(runIngestion({ dataDir: dir, loadServices: async () => { loaded = true; throw new Error('must not run'); } }), /cannot read or parse JSON/);
    assert.equal(loaded, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('validation failure blocks ingestion before services', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'brag-knowledge-test-'));
  try {
    const sources = fixture(); sources[knowledgeFiles[1]][0].id = sources[knowledgeFiles[0]][0].id;
    for (const file of knowledgeFiles) await writeFile(path.join(dir, file), JSON.stringify(sources[file]));
    let loaded = false;
    await assert.rejects(runIngestion({ dataDir: dir, loadServices: async () => { loaded = true; } }), /duplicate ID/);
    assert.equal(loaded, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('provenance survives ingestion normalization and canonical retrieval', async () => {
  const items = await prepareKnowledgeIngestion();
  for (const item of items) {
    const chunk = normalizeChunk({ ...item, chunk_text: item.text });
    assert.deepEqual(chunk.metadata.sourceReferences, item.metadata.sourceReferences);
    assert.ok(chunk.chunk_text.length > 20);
  }
});
test('near duplicates produce review warnings', () => {
  const sources = fixture(); const copy = structuredClone(sources[knowledgeFiles[0]][0]);
  copy.id = 'fixture:duplicate'; sources[knowledgeFiles[0]].push(copy);
  assert.ok(validateCorpus(sources).warnings.some(w => w.includes('fixture:duplicate')));
});
