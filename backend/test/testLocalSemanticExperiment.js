import test from 'node:test';
import assert from 'node:assert/strict';
import { loadKnowledgeRelease } from '../src/rag/knowledgeRelease.js';
import { createLocalAnswerEngine } from '../src/rag/localAnswerEngine.js';
import { fuseRanks } from '../experiments/localSemanticIndex.mjs';
import { decideWithReviewedFacets } from '../experiments/semanticSufficiency.mjs';

const release = await loadKnowledgeRelease();

test('experiment ranking preserves exact FAQ, applicability filters and governed sufficiency', () => {
  const ranked = [{ id: 'qa:postgresql-sql:pool-lifecycle', score: 1 }];
  const engine = createLocalAnswerEngine(release, { rankCandidates: () => ranked, decide: decideWithReviewedFacets });
  assert.equal(engine.answer('What is RAG?').metadata.localAnswer.decision, 'local_answer_accepted');
  assert.deepEqual(engine.index.search('Explain reused DB connections', { filters: { parentRecordId: 'nonexistent' } }), []);
  for (const query of [
    'Investigate my repository connection pool',
    'How does PostgreSQL v99 connection pooling work?',
    'Can PostgreSQL connection pooling avoid reusing connections without opening a socket?',
    'Show sample code for PostgreSQL connection pooling with savepoint retries',
  ]) assert.notEqual(engine.answer(query).metadata.localAnswer.decision, 'local_answer_accepted', query);
});

test('rank fusion rewards agreement and retains a single candidate per governed answer', () => {
  const lexical = [{id:'a'}, {id:'b'}];
  const semantic = [{id:'c'}, {id:'b'}];
  assert.deepEqual(fuseRanks(lexical, semantic).map(row => row.id), ['b','a','c']);
});
