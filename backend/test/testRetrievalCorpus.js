import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { corpus, snapshot, config, embedderFor, vector, FakePgClient } from './helpers/experimentalFixtures.js';
import { buildRetrievalSnapshot, createSnapshotLoader } from '../src/rag/retrievalSnapshot.js';
import { createStrictEmbedder, embeddingIdentity, validateEmbedding, prepareEmbeddingRows } from '../src/rag/experimentalEmbeddings.js';
import { validateExperimentalDatabaseConfig, createExperimentalVectorStore } from '../src/rag/experimentalVectorStore.js';
import { prepareMetadataCorpus } from '../src/rag/metadataCorpus.js';
import { loadKnowledgeCorpus } from '../src/rag/knowledgeCorpus.js';

test('snapshot checks fingerprint, manifest, hashes, IDs, category, source and completeness', () => {
  for (const mutate of [c => c.corpusIdentity = '0'.repeat(64), c => c.chunks.pop(), c => c.chunks.push(c.chunks[0]),
    c => c.chunks[0].chunk_text += 'stale', c => c.chunks[0].source = 'stale', c => c.chunks[0].category = 'wrong',
    c => c.chunks[0].metadata.sourceReferences[0].section += 'stale', c => c.manifest[0].metadataHash = 'stale']) {
    const candidate = structuredClone(corpus); mutate(candidate);
    assert.throws(() => buildRetrievalSnapshot(corpus, candidate), /invalid_snapshot/);
  }
});
test('snapshot owns immutable data and reusable loader prepares once', async () => {
  assert.throws(() => { snapshot.chunks[0].metadata.title = 'corrupt'; }, TypeError);
  assert.throws(() => { snapshot.index.getChildren = () => []; }, TypeError);
  let calls = 0;
  const load = createSnapshotLoader({ load: async () => { calls++; return corpus; } });
  const [a,b] = await Promise.all([load(), load()]);
  assert.equal(a,b); assert.equal(await load(),a); assert.equal(calls,1);
});
test('embedding compatibility identity includes corpus and complete request semantics', () => {
  assert.notEqual(embeddingIdentity(corpus.corpusIdentity), embeddingIdentity('0'.repeat(64)));
  assert.notEqual(embeddingIdentity(corpus.corpusIdentity), embeddingIdentity(corpus.corpusIdentity, { model:'other', dimensions:768 }));
});
test('strict embeddings reject native-dimension slicing, nonfinite values and zero norm', () => {
  for (const value of [Array(3072).fill(1), Array(767).fill(1), Array(768).fill(0), Array(768).fill(1e-300), [NaN,...Array(767).fill(1)], [Infinity,...Array(767).fill(1)]]) assert.throws(() => validateEmbedding(value), /invalid_embedding/);
});
test('embedder preserves legacy request semantics, uses isolated cache and rejects bad provider response', async () => {
  let calls = 0, request;
  const embed = createStrictEmbedder({ corpusIdentity: corpus.corpusIdentity, requestEmbedding: async input => { calls++; request=input; return {embedding:{values:vector()}}; } });
  const a = await embed.embed('  jwt.verify  '); a[0]=999;
  assert.equal((await embed.embed('  jwt.verify  '))[0],1); assert.equal(calls,1);
  assert.equal(request.model,'gemini-embedding-001');
  assert.equal(request.request.content.parts[0].text,'jwt.verify'); assert.equal(request.request.outputDimensionality,768);
  await embed.embed('jwt.verify'); assert.equal(calls,2);
  const invalid = createStrictEmbedder({corpusIdentity:corpus.corpusIdentity,requestEmbedding:async()=>({embedding:{values:Array(3072).fill(1)}})});
  await assert.rejects(invalid.embed('text'),/invalid_embedding/);
});
test('production configuration cannot be selected implicitly or through URL query overrides', () => {
  for (const value of [undefined, {}, {connectionString:config.connectionString}, {...config, connectionString:'postgresql://fixture:fixture@remote.example/brag_experimental_test'},
    {...config,connectionString:'postgresql://fixture:fixture@localhost/neondb'}, {...config,connectionString:'postgresql://localhost/brag_experimental'},
    {...config,connectionString:'postgresql://fixture:fixture@localhost:0/brag_experimental'}, {...config,connectionString:config.connectionString+'?host=remote.example'}]) assert.throws(()=>validateExperimentalDatabaseConfig(value),/configuration_required/);
  assert.equal(validateExperimentalDatabaseConfig(config).database,'brag_experimental_test');
});
test('staging is generation-isolated, complete, idempotent and never deletes', async () => {
  const client = new FakePgClient(), embedder = embedderFor(snapshot);
  const store = createExperimentalVectorStore({snapshot,embedder,client,config});
  await assert.rejects(store.initialize(),/not_authorized/);
  await store.initialize({allowSchemaCreation:true});
  const rows = await prepareEmbeddingRows(snapshot,embedder);
  await store.stage(rows); await store.stage(rows);
  assert.equal(client.rows.size,120); assert.equal((await store.verifyGeneration()).ready,true);
  const {sources}=await loadKnowledgeCorpus();
  const other=buildRetrievalSnapshot(prepareMetadataCorpus(sources,{maxChars:2100}));
  const e2=embedderFor(other), s2=createExperimentalVectorStore({snapshot:other,embedder:e2,client,config});
  await s2.stage(await prepareEmbeddingRows(other,e2));
  assert.equal(client.rows.size,240); assert.equal(client.generations.size,2);
  assert.ok(client.calls.some(q=>q.text.includes('PRIMARY KEY (generation_id,id)')));
  assert.ok(!client.calls.some(q=>/DELETE|TRUNCATE|DROP/.test(q.text)));
});
test('missing, extra, stale, wrong embedding and incomplete generations are rejected', async () => {
  for (const mutate of [c=>c.rows.delete([...c.rows.keys()][0]), c=>c.rows.set('extra',{...[...c.rows.values()][0],id:'extra'}),
    c=>[...c.rows.values()][0].chunk_text+='stale',c=>[...c.rows.values()][0].embedding=Array(767).fill(1),
    c=>[...c.rows.values()][0].corpus_identity='wrong',c=>[...c.generations.values()][0].ready=false]) {
    const client=new FakePgClient(),embedder=embedderFor(snapshot),store=createExperimentalVectorStore({snapshot,embedder,client,config});
    await store.stage(await prepareEmbeddingRows(snapshot,embedder)); mutate(client);
    await assert.rejects(store.verifyGeneration());
  }
});
test('invalid preparation performs zero SQL writes; filtered eligibility precedes vector limit',async()=>{
  const client=new FakePgClient(),embedder=embedderFor(snapshot),store=createExperimentalVectorStore({snapshot,embedder,client,config});
  await assert.rejects(store.stage([]),/incomplete_embedding_preparation/);assert.equal(client.calls.length,0);
  await store.stage(await prepareEmbeddingRows(snapshot,embedder));
  const id=snapshot.chunks.at(-1).id;
  assert.equal((await store.search('query',{eligibleIds:[id],limit:1}))[0].id,id);
  const sql=client.calls.at(-1);assert.ok(sql.text.indexOf('id=ANY')<sql.text.indexOf('LIMIT'));
  assert.deepEqual(sql.values[3],[id]);
});
test('isolated connector never imports the legacy dotenv/database connector',async()=>{
  const source=await readFile(new URL('../src/rag/experimentalVectorStore.js',import.meta.url),'utf8');
  assert.ok(!source.includes("from '../db/connection.js'"));
  assert.ok(!source.includes('process.env.DATABASE_URL'));
});
