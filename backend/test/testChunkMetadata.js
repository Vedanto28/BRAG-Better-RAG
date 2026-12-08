import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { loadKnowledgeCorpus } from '../src/rag/knowledgeCorpus.js';
import { chunkCorpus, createChunkManifest, compareChunkManifests } from '../src/rag/chunkingService.js';
import { metadataHash, canonicalSerialize, validateChunkMetadata, enrichChunkMetadata } from '../src/rag/chunkMetadata.js';
import { prepareMetadataCorpus } from '../src/rag/metadataCorpus.js';
import { buildChunkIndex } from '../src/rag/chunkIndex.js';
import { filterExperimentalChunks } from '../src/rag/metadataFilters.js';
import { normalizeChunk, isDiagnosticChunk, attachRetrievedContext } from '../src/services/retrievalContract.js';
import { buildRetrievalResult } from '../src/services/retrievalEngine.js';

const { sources } = await loadKnowledgeCorpus();
const corpus = prepareMetadataCorpus(sources);
const chunks = corpus.chunks;
const parent = id => chunks.filter(c => c.metadata.parentRecordId === id);
const rehash = c => { c.metadata.metadataHash = metadataHash(c.metadata); return c; };

test('all experimental metadata validates with parent identity semantics', () => {
  assert.equal(chunks.length, 120);
  assert.equal(new Set(chunks.map(c => c.metadata.id)).size, 88);
  for (const chunk of chunks) assert.equal(validateChunkMetadata(chunk), true);
});
for (const [label, mutate] of [
  ['parent identity', c => c.metadata.id = 'wrong'],
  ['index', c => c.metadata.chunkIndex = -1],
  ['count', c => c.metadata.chunkCount = 0],
  ['provenance', c => c.metadata.sourceReferences = []],
  ['record type', c => c.metadata.recordType = 'maybe'],
  ['schema version', c => c.metadata.metadataSchemaVersion = 'v999'],
  ['projection', c => c.metadata.searchable.section.terms = 'not an array'],
  ['source', c => c.source = 'wrong.json']
]) test(`metadata rejects invalid ${label}`, () => assert.throws(() => validateChunkMetadata(mutateClone(mutate)), /Invalid chunk metadata/));
function mutateClone(mutate) { const c = structuredClone(chunks[0]); mutate(c); return c; }

test('source immutability and nested provenance preservation', () => {
  const before = structuredClone(sources);
  const generated = prepareMetadataCorpus(sources);
  generated.chunks[0].metadata.sourceReferences[0].title = 'mutated';
  generated.chunks[0].metadata.searchable.parent.keywords.push('test');
  assert.deepEqual(sources, before);
  for (const c of chunks) {
    const record = sources[c.source].find(r => r.id === c.metadata.id);
    assert.deepEqual(c.metadata.sourceReferences, record.sourceReferences);
    assert.deepEqual(c.metadata.applicability, record.applicability);
    assert.equal(c.metadata.lastVerifiedAt, record.lastVerifiedAt);
  }
});
test('hash is deterministic and independent of recursive object key ordering', () => {
  const reverseKeys = value => Array.isArray(value) ? value.map(reverseKeys) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseKeys(v)])) : value;
  for (const c of chunks) assert.equal(metadataHash(c.metadata), metadataHash(reverseKeys(c.metadata)));
  assert.equal(canonicalSerialize({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.throws(() => canonicalSerialize({ no: undefined }), /finite JSON/);
});
test('ordered arrays are significant but volatile and self-referential fields are excluded', () => {
  const m = structuredClone(parent('pg-001')[0].metadata);
  const first = metadataHash(m);
  m.preparedAt = 'volatile'; m.contentHash = 'text hash'; m.corpusIdentity = 'identity'; m.metadataHash = 'self';
  assert.equal(metadataHash(m), first);
  m.investigationSteps.reverse();
  assert.notEqual(metadataHash(m), first);
});
test('provenance, applicability and verification dates change metadata hash', () => {
  for (const mutate of [m => m.sourceReferences[0].section += ' revised', m => m.applicability.versionScope += ' revised', m => m.lastVerifiedAt = '2026-12-07']) {
    const m = structuredClone(chunks[0].metadata); mutate(m);
    assert.notEqual(metadataHash(m), chunks[0].metadata.metadataHash);
  }
});
test('manifest separates added, removed, text, metadata-only and unchanged chunks', () => {
  const previous = chunks.slice(0, 4).map(c => structuredClone(c));
  const next = structuredClone(previous);
  next[0].metadata.sourceReferences[0].section += ' revised'; rehash(next[0]);
  next[1].metadata.contentHash = 'text changed';
  next.pop(); next.push(structuredClone(chunks[5]));
  const diff = compareChunkManifests(createChunkManifest(previous), createChunkManifest(next));
  assert.deepEqual(diff.metadataOnlyChanged, [previous[0].id]);
  assert.deepEqual(diff.contentChanged, [previous[1].id]);
  assert.deepEqual(diff.changed, diff.contentChanged);
  assert.deepEqual(diff.unchanged, [previous[2].id]);
  assert.deepEqual(diff.removed, [previous[3].id]);
  assert.deepEqual(diff.added, [chunks[5].id]);
});
test('fingerprint repeats and source reordering does not change it', () => {
  assert.equal(prepareMetadataCorpus(sources).corpusIdentity, corpus.corpusIdentity);
  const reordered = Object.fromEntries(Object.entries(sources).reverse().map(([f, rows]) => [f, [...rows].reverse()]));
  assert.equal(prepareMetadataCorpus(reordered).corpusIdentity, corpus.corpusIdentity);
  const reversedChunks = enrichChunkMetadata(chunkCorpus(sources).reverse());
  assert.deepEqual(createChunkManifest(reversedChunks), corpus.manifest);
});
test('meaningful content, provenance and effective options each change fingerprint', () => {
  const content = structuredClone(sources); content['knowledgeBase.json'][0].content += ' Additional implementation detail.';
  assert.notEqual(prepareMetadataCorpus(content).corpusIdentity, corpus.corpusIdentity);
  const provenance = structuredClone(sources); provenance['knowledgeBase.json'][0].sourceReferences[0].section += ' revised';
  assert.notEqual(prepareMetadataCorpus(provenance).corpusIdentity, corpus.corpusIdentity);
  // Higher hard max leaves current text unchanged but still denotes a distinct configuration.
  assert.notEqual(prepareMetadataCorpus(sources, { maxChars: 2100 }).corpusIdentity, corpus.corpusIdentity);
  assert.throws(() => prepareMetadataCorpus(sources, { typo: 1 }), /Unknown chunking option/);
});
test('parent-child index returns ordered children, parent, section and siblings', () => {
  const index = buildChunkIndex([...chunks].reverse());
  const children = index.getChildren('pg-001');
  assert.deepEqual(children.map(c => c.metadata.chunkIndex), [0, 1, 2]);
  assert.equal(index.getParent(children[0].id).id, 'pg-001');
  assert.equal(index.getChunk(children[1].id).id, children[1].id);
  assert.equal(index.getSiblings(children[0].id).length, 2);
  assert.ok(index.getBySection('fix-search').every(c => c.metadata.sectionType === 'fix-search'));
  children[0].metadata.title = 'mutated';
  assert.notEqual(index.getChildren('pg-001')[0].metadata.title, 'mutated');
  assert.deepEqual(index.getChildren('missing'), []);
});
test('index rejects duplicates, missing children and inconsistent relationship positions', () => {
  assert.throws(() => buildChunkIndex([...chunks, chunks[0]]), /Duplicate/);
  assert.throws(() => buildChunkIndex(parent('pg-001').slice(1)), /Inconsistent parent/);
  const bad = structuredClone(parent('pg-001'));
  bad[1].metadata.chunkIndex = 0; rehash(bad[1]);
  assert.throws(() => buildChunkIndex(bad), /Inconsistent parent/);
  const mixed = structuredClone(chunks); mixed[0].metadata.corpusIdentity = '0'.repeat(64);
  assert.throws(() => buildChunkIndex(mixed), /Mixed corpus/);
  const inconsistent = structuredClone(parent('pg-001'));
  inconsistent[1].metadata.commonCauses.push('different parent snapshot'); rehash(inconsistent[1]);
  assert.throws(() => buildChunkIndex(inconsistent), /Inconsistent parent/);
});
test('section-local projection exposes only structured fields assigned to the child', () => {
  const children = parent('pg-001');
  assert.match(children[0].metadata.searchable.section.text, /Common Causes:/);
  assert.doesNotMatch(children[0].metadata.searchable.section.text, /Typical Fix:|Investigation Steps:/);
  assert.match(children[1].metadata.searchable.section.text, /Typical Evidence:/);
  assert.doesNotMatch(children[1].metadata.searchable.section.text, /Common Causes:|Typical Fix:/);
  assert.match(children[2].metadata.searchable.section.text, /Code Search Hints:/);
  assert.doesNotMatch(children[2].metadata.searchable.section.text, /Symptoms:|Typical Evidence:/);
});
test('unrelated parent keywords and sibling diagnostic fields do not contaminate local search', () => {
  const copy = structuredClone(sources);
  const record = copy['backendKnowledgeBase.json'].find(r => r.id === 'pg-001');
  record.keywords.push('PARENT_ONLY_IDENTIFIER');
  record.commonCauses.push('SYMPTOMS_ONLY_IDENTIFIER');
  const generated = prepareMetadataCorpus(copy).chunks.filter(c => c.metadata.parentRecordId === 'pg-001');
  for (const c of generated) {
    assert.ok(c.metadata.searchable.parent.keywords.includes('PARENT_ONLY_IDENTIFIER'));
    assert.ok(!c.metadata.searchable.section.text.includes('PARENT_ONLY_IDENTIFIER'));
    if (c.metadata.sectionType !== 'symptoms-causes') assert.ok(!c.metadata.searchable.section.text.includes('SYMPTOMS_ONLY_IDENTIFIER'));
  }
});
test('oversized fragments carry only the local slice and preserve exact technical identifiers', () => {
  const copy = structuredClone(sources);
  const record = copy['backendKnowledgeBase.json'].find(r => r.id === 'pg-001');
  record.commonCauses.push('UNIQUE_CAUSE_MARKER ' + 'padding '.repeat(600));
  const generated = prepareMetadataCorpus(copy).chunks.filter(c => c.metadata.parentRecordId === 'pg-001' && c.metadata.sectionType === 'symptoms-causes');
  assert.ok(generated.length > 1);
  assert.equal(generated.filter(c => c.metadata.searchable.section.text.includes('UNIQUE_CAUSE_MARKER')).length, 1);
  const terms = parent('pg-002')[0].metadata.searchable.section.terms;
  assert.ok(terms.includes('40P01'));
  assert.ok(parent('pg-001')[2].metadata.searchable.section.text.includes('pool.query()'));
});
test('explicit conceptual type overrides category regex; diagnostic guidance stays hypothetical', () => {
  assert.equal(isDiagnosticChunk(parent('general:cors-001')[0]), false);
  assert.equal(isDiagnosticChunk(parent('pg-001')[0]), true);
  const result = buildRetrievalResult({ keywordMatches: [parent('pg-001')[0]] });
  assert.match(attachRetrievedContext('Base', result), /not confirmed for this repository/);
});
test('legacy records without explicit type keep previous behavior', () => {
  assert.equal(isDiagnosticChunk({ category: 'cors', metadata: {} }), true);
  assert.equal(isDiagnosticChunk({ category: 'project', metadata: {} }), false);
  assert.equal(isDiagnosticChunk({ category: 'project', metadata: { symptoms: [] } }), true);
  assert.equal(isDiagnosticChunk({ category: 'project', metadata: { recordType: 'invalid', symptoms: [] } }), true);
});
test('technology, category, source, parent, section, version and corpus filters are exact', () => {
  const sample = parent('pg-001')[0];
  const criteria = { technology: sample.metadata.applicability.technology, category: sample.category,
    parentRecordId: 'pg-001', source: sample.source, recordType: 'diagnostic',
    sectionType: 'symptoms-causes', versionScope: sample.metadata.applicability.versionScope,
    corpusIdentity: corpus.corpusIdentity };
  assert.deepEqual(filterExperimentalChunks(chunks, criteria).matches.map(c => c.id), [sample.id]);
  assert.equal(filterExperimentalChunks(chunks, { versionScope: '>=8' }).matches.length, 0);
});
test('normalized matching handles case/whitespace but identities remain exact', () => {
  assert.ok(filterExperimentalChunks(chunks, { technology: '  NODE-POSTGRES  ' }, { mode: 'normalized' }).matches.length > 0);
  assert.equal(filterExperimentalChunks(chunks, { parentRecordId: 'PG-001' }, { mode: 'normalized' }).matches.length, 0);
  assert.equal(filterExperimentalChunks(chunks, { category: 'DATABASE-POSTGRESQL' }).matches.length, 0);
});
test('unknown applicability is distinct from mismatch with explicit inclusion policy', () => {
  const unknown = structuredClone(chunks[0]); delete unknown.metadata.applicability;
  const result = filterExperimentalChunks([unknown], { technology: 'PostgreSQL' });
  assert.equal(result.unknown.length, 1); assert.equal(result.mismatches.length, 0); assert.equal(result.matches.length, 0);
  assert.equal(filterExperimentalChunks([unknown], { technology: 'PostgreSQL' }, { unknown: 'include' }).matches.length, 1);
  const known = filterExperimentalChunks([chunks[0]], { technology: 'nonexistent' });
  assert.equal(known.mismatches.length, 1);
});
test('filters OR values within fields and AND across fields', () => {
  const result = filterExperimentalChunks(chunks, { parentRecordId: ['pg-001', 'auth-005'], sectionType: 'fix-search' });
  assert.equal(result.matches.length, 2);
  assert.throws(() => filterExperimentalChunks(chunks, { guessedField: 'x' }), /Invalid filter/);
  assert.throws(() => filterExperimentalChunks(chunks, { category: [] }), /Invalid filter/);
});
test('canonical retrieval shape and meaningful context remain compatible', () => {
  for (const c of chunks) assert.deepEqual(normalizeChunk(c), c);
  const result = buildRetrievalResult({ vectorMatches: [parent('general:cors-001')[0]], keywordMatches: [parent('general:cors-001')[0]] });
  assert.equal(result.retrievalMethod, 'hybrid');
  assert.ok(result.generalContext.length > 0); assert.equal(result.debuggingContext, '');
  assert.doesNotMatch(attachRetrievedContext('Base', result), /undefined/);
});
test('metadata corpus generation works with all external service modules blocked', () => {
  const url = new URL('../src/rag/metadataCorpus.js', import.meta.url).href;
  const code = `import {registerHooks} from 'node:module';registerHooks({resolve(s,c,n){if(/^(node:)?(http|https|net|tls|dns|child_process)$/.test(s)||/embeddingService|connection\\.js|dotenv|^pg$|generative-ai/.test(s))throw Error('external');return n(s,c);}});const {loadMetadataCorpus}=await import(${JSON.stringify(url)});const corpus=await loadMetadataCorpus();if(corpus.chunks.length!==120)throw Error('count');`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
test('Phase 3A identities and text remain exactly the reviewed historical manifest', async () => {
  const saved = JSON.parse(await readFile(new URL('../../docs/rag-2.0/phase-3a-manifest.json', import.meta.url)));
  assert.deepEqual(corpus.manifest.map(({ metadataHash, ...entry }) => entry), saved.manifest);
  const enriched = JSON.parse(await readFile(new URL('../../docs/rag-2.0/phase-3b-manifest.json', import.meta.url)));
  assert.deepEqual(corpus.manifest, enriched.manifest);
  assert.equal(corpus.corpusIdentity, enriched.corpusIdentity);
});

test('reviewed metadata fixtures separate parent relevance from logical section labels', async () => {
  const fixtures = JSON.parse(await readFile(new URL('./fixtures/metadataRelevance.json', import.meta.url)));
  assert.equal(fixtures.length, 30);
  assert.equal(new Set(fixtures.map(row => row.id)).size, 30);
  assert.ok(fixtures.filter(row => row.sectionLabels.length > 0).length >= 12);
  for (const row of fixtures) {
    assert.ok(row.rationale.length > 20 && row.parentLabelStatus);
    for (const id of row.relevantParentIds) assert.ok(parent(id).length > 0);
    for (const label of row.sectionLabels) {
      assert.ok(row.relevantParentIds.includes(label.parentRecordId));
      assert.ok(parent(label.parentRecordId).some(c => c.metadata.sectionType === label.sectionType));
      assert.ok(label.rationale.length > 20);
    }
    if (row.kind === 'ambiguous') assert.equal(row.parentLabelStatus, 'incomplete-ambiguous');
    if (row.kind === 'irrelevant') assert.deepEqual(row.relevantParentIds, []);
  }
});
test('offline guard removes configuration and blocks database transport before test imports', () => {
  const guard = new URL('./offlineGuard.js', import.meta.url).href;
  const code = `import assert from 'node:assert/strict';import dotenv from 'dotenv';import net from 'node:net';
    assert.equal(process.env.DATABASE_URL,undefined);assert.equal(process.env.GEMINI_API_KEY,undefined);
    assert.deepEqual(dotenv.config(),{parsed:{}});assert.throws(()=>net.connect(5432,'localhost'),/OFFLINE_TEST/);
    assert.throws(()=>fetch('https://example.com'),/OFFLINE_TEST/);`;
  const result = spawnSync(process.execPath, ['--import', guard, '--input-type=module', '-e', code], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: 'blocked-test-placeholder', GEMINI_API_KEY: 'blocked-test-placeholder' }
  });
  assert.equal(result.status, 0, result.stderr);
});
