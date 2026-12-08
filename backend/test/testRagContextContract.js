import test from 'node:test';
import assert from 'node:assert/strict';
import { retrieveWithSources } from '../src/services/retrievalEngine.js';
import { attachRetrievedContext } from '../src/services/retrievalContract.js';

const diagnostic = { id: 'db-1', category: 'database', source: 'fixture.json',
  symptoms: ['pool exhausted'], commonCauses: ['connections not released'],
  investigationSteps: ['inspect active connections'] };
const general = { id: 'brag-1', category: 'project', source: 'fixture.json',
  topic: 'BRAG architecture', content: 'The server retrieves curated knowledge.' };
const keyword = (...matches) => async () => ({ chunks: matches });
const vector = (...matches) => async () => matches;
const retrieve = (v, k) => retrieveWithSources('connection question', { vectorSearch: v, keywordSearch: k });

test('vector only preserves text and method', async () => {
  const result = await retrieve(vector({ ...diagnostic, chunk_text: 'Vector diagnostic text', metadata: diagnostic }), keyword());
  assert.equal(result.retrievalMethod, 'vector');
  assert.equal(result.status, 'success');
  assert.equal(result.chunks[0].chunk_text, 'Vector diagnostic text');
  assert.equal(result.vectorMatchesCount, 1);
});

test('keyword only preserves full diagnostic text, source and metadata', async () => {
  const result = await retrieve(vector(), keyword(diagnostic));
  assert.equal(result.retrievalMethod, 'keyword');
  assert.equal(result.fallbackReason, 'no_vector_matches');
  assert.match(result.chunks[0].chunk_text, /connections not released/);
  assert.equal(result.chunks[0].source, 'fixture.json');
  assert.equal(result.chunks[0].metadata.id, diagnostic.id);
  assert.match(result.debuggingContext, /pool exhausted/);
});

test('hybrid RRF merges overlapping IDs without duplicating context', async () => {
  const result = await retrieve(vector({ ...diagnostic, chunk_text: 'Vector diagnostic text', metadata: diagnostic }), keyword(diagnostic, general));
  assert.equal(result.retrievalMethod, 'hybrid');
  assert.equal(result.chunks[0].id, diagnostic.id);
  assert.equal(result.chunks.filter(c => c.id === diagnostic.id).length, 1);
  assert.equal(result.debuggingContext.split('Vector diagnostic text').length - 1, 1);
  assert.equal(result.keywordMatchesCount, 2);
});

test('empty query and legitimate zero results are safe', async () => {
  const empty = await retrieveWithSources(' ', { vectorSearch: vector(), keywordSearch: keyword() });
  assert.equal(empty.status, 'empty');
  assert.equal(empty.retrievalMethod, 'none');
  assert.equal(attachRetrievedContext('Base prompt', empty), 'Base prompt');
  const zero = await retrieve(vector(), keyword());
  assert.equal(zero.status, 'empty');
  assert.equal(zero.fallbackReason, null);
});

for (const reason of ['database_unavailable', 'embedding_failure', 'vector_search_failure']) {
  test(`vector ${reason} falls back with safe metadata`, async () => {
    const result = await retrieve(async () => { throw Object.assign(new Error('private detail'), { code: reason }); }, keyword(diagnostic));
    assert.equal(result.status, 'degraded');
    assert.equal(result.retrievalMethod, 'keyword');
    assert.equal(result.fallbackReason, reason);
    assert.match(result.debuggingContext, /connections not released/);
    assert.doesNotMatch(JSON.stringify(result), /private detail/);
  });
}

test('diagnostic fixture reaches the exact prompt attachment used by the orchestrator', async () => {
  const result = await retrieve(vector(), keyword(diagnostic));
  const prompt = attachRetrievedContext('Base instruction', result);
  assert.match(prompt, /Retrieved Context:[\s\S]*connections not released/);
  assert.match(prompt, /not confirmed for this repository/);
  assert.doesNotMatch(prompt, /undefined: undefined/);
});

test('general knowledge fixture reaches the prompt once', async () => {
  const result = await retrieve(vector(), keyword(general));
  const prompt = attachRetrievedContext('Base instruction', result);
  assert.match(prompt, /The server retrieves curated knowledge/);
  assert.equal(prompt.split('The server retrieves curated knowledge').length - 1, 1);
  assert.doesNotMatch(prompt, /undefined/);
});
