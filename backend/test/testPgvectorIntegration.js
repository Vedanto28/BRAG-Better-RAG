import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import pg from 'pg';
import {snapshot} from './helpers/experimentalFixtures.js';
import {createStrictEmbedder,prepareEmbeddingRows} from '../src/rag/experimentalEmbeddings.js';
import {createExperimentalVectorStore,validateExperimentalDatabaseConfig} from '../src/rag/experimentalVectorStore.js';
import {createSnapshotLoader} from '../src/rag/retrievalSnapshot.js';
import {createRagRuntime} from '../src/rag/ragRuntime.js';
import {loadKnowledgeRelease} from '../src/rag/knowledgeRelease.js';
if(process.env.BRAG_ISOLATED_SQL_AUTHORIZED!=='true'||!process.env.BRAG_TEST_PG_PASSWORD)throw new Error('Isolated test configuration required');
const config={authorizedNonProduction:true,connectionString:`postgresql://brag_ci:${encodeURIComponent(process.env.BRAG_TEST_PG_PASSWORD)}@127.0.0.1:55432/brag_experimental_ci`};
const connection=validateExperimentalDatabaseConfig(config),clients=[];
async function connect(){const c=new pg.Client(connection);c.on('error',()=>{});await c.connect();clients.push(c);return c;}
const direction=i=>[Math.cos(i/120),Math.sin(i/120),...Array(766).fill(0)];
const embedder=s=>createStrictEmbedder({corpusIdentity:s.corpusIdentity,requestEmbedding:async({request})=>({embedding:{values:direction(request.content.parts[0].text==='fixture-search'?119:s.chunks.findIndex(c=>c.chunk_text.trim().slice(0,8000)===request.content.parts[0].text))}})});

test('real isolated PostgreSQL/pgvector adapter execution (fixture vectors, not semantic quality)',async t=>{
  const control=await connect(),client=await connect(),embedding=embedder(snapshot);
  const store=createExperimentalVectorStore({config,client,snapshot,embedder:embedding});
  try{
    await control.query('CREATE EXTENSION IF NOT EXISTS vector');
    await control.query('CREATE TABLE knowledge_chunks (id text PRIMARY KEY, marker text)');
    await control.query("INSERT INTO knowledge_chunks VALUES ('legacy-fixture','preserve')");
    await t.test('isolated schema, complete staging, readiness, 768 dimensions and idempotence',async()=>{
      await store.initialize({allowSchemaCreation:true});const rows=await prepareEmbeddingRows(snapshot,embedding);
      await store.stage(rows);await store.stage(rows);
      assert.equal((await store.verifyGeneration()).count,120);
      assert.equal((await control.query('SELECT vector_dims(embedding) AS dims FROM brag_experimental.vector_chunks LIMIT 1')).rows[0].dims,768);
    });
    await t.test('real cosine ordering and eligibility-before-limit with independent limits',async()=>{
      const ids=snapshot.chunks.map(c=>c.id),results=await store.search('fixture-search',{eligibleIds:ids,limit:3,threshold:-1});
      assert.equal(results.length,3);assert.equal(results[0].id,snapshot.chunks[119].id);
      assert.equal((await store.search('fixture-search',{eligibleIds:[ids[0]],limit:1,threshold:-1}))[0].id,ids[0]);
    });
    const id=snapshot.chunks[0].id,gen=store.generationId;
    await t.test('missing rows, extra rows, stale metadata and mixed identity are rejected',async()=>{
      await control.query('DELETE FROM brag_experimental.vector_chunks WHERE generation_id=$1 AND id=$2',[gen,id]);
      await assert.rejects(store.verifyGeneration(),/incomplete/);await store.stage(await prepareEmbeddingRows(snapshot,embedding));
      await control.query("INSERT INTO brag_experimental.vector_chunks SELECT generation_id,corpus_identity,embedding_identity,'extra',chunk_text,category,source,metadata,embedding FROM brag_experimental.vector_chunks WHERE generation_id=$1 LIMIT 1",[gen]);
      await assert.rejects(store.verifyGeneration(),/incomplete/);await control.query("DELETE FROM brag_experimental.vector_chunks WHERE generation_id=$1 AND id='extra'",[gen]);
      await control.query("UPDATE brag_experimental.vector_chunks SET metadata=jsonb_set(metadata,'{title}','\"stale\"') WHERE generation_id=$1 AND id=$2",[gen,id]);
      await assert.rejects(store.verifyGeneration());
      await control.query('UPDATE brag_experimental.vector_chunks SET metadata=$3::jsonb,corpus_identity=$4 WHERE generation_id=$1 AND id=$2',[gen,id,JSON.stringify(snapshot.chunks[0].metadata),'mixed']);
      await assert.rejects(store.verifyGeneration(),/mixed/);
      await control.query('UPDATE brag_experimental.vector_chunks SET corpus_identity=$3 WHERE generation_id=$1 AND id=$2',[gen,id,snapshot.corpusIdentity]);
    });
    await t.test('published generation remains pinned through rollback; legacy corpus stays intact',async()=>{
      const runtime=createRagRuntime();await runtime.publish({snapshot,vectorStore:store,retriever:{corpusIdentity:snapshot.corpusIdentity},repositoryIdentity:'fixture/project'});
      const lease=runtime.capture('v2');runtime.rollback();assert.equal(runtime.capture().mode,'legacy');
      assert.equal((await lease.bundle.vectorStore.verifyGeneration()).count,120);
      assert.equal((await control.query("SELECT marker FROM knowledge_chunks WHERE id='legacy-fixture'")).rows[0].marker,'preserve');
    });
    await t.test('invalid dimensions, nonfinite and zero norm are rejected before staging',async()=>{
      for(const vector of [Array(767).fill(1),Array(768).fill(0),[NaN,...Array(767).fill(1)]]){
        const rows=await prepareEmbeddingRows(snapshot,embedding);rows[0].embedding=vector;await assert.rejects(store.stage(rows),/invalid_embedding/);
      }
      await assert.rejects(control.query("UPDATE brag_experimental.vector_chunks SET embedding='[1,2]'::vector WHERE generation_id=$1 AND id=$2",[gen,id]));
      assert.equal((await store.verifyGeneration()).count,120);
    });
    await t.test('different generation can share IDs; interrupted staging rolls back',async()=>{
      const other=await createSnapshotLoader({options:{maxChars:2100}})(),e=embedder(other),otherClient=await connect();
      assert.notEqual(other.corpusIdentity,snapshot.corpusIdentity);
      const second=createExperimentalVectorStore({config,client:otherClient,snapshot:other,embedder:e});
      await second.stage(await prepareEmbeddingRows(other,e));assert.equal((await second.verifyGeneration()).ready,true);
      assert.equal((await store.verifyGeneration()).count,120);
      const third=await createSnapshotLoader({options:{maxChars:2200}})(),thirdClient=await connect();let inserts=0;
      assert.notEqual(third.corpusIdentity,other.corpusIdentity);
      const broken=createExperimentalVectorStore({config,snapshot:third,embedder:embedder(third),client:{query:async args=>{
        if(args.text.includes('INSERT INTO brag_experimental.vector_chunks')&&++inserts===2)throw new Error('fixture interruption');return thirdClient.query(args);
      }}});
      await assert.rejects(broken.stage(await prepareEmbeddingRows(third,embedder(third))));
      assert.equal((await control.query('SELECT count(*)::int AS n FROM brag_experimental.vector_generations WHERE generation_id=$1',[broken.generationId])).rows[0].n,0);
    });
    await t.test('independent concurrent clients stage idempotently and search concurrently',async()=>{
      const second=createExperimentalVectorStore({config,client:await connect(),snapshot,embedder:embedding});
      const rows=await prepareEmbeddingRows(snapshot,embedding);await Promise.all([store.stage(rows),second.stage(rows)]);
      const found=await Promise.all([store,second,store].map(s=>s.search('fixture-search',{eligibleIds:snapshot.chunks.map(c=>c.id),limit:2,threshold:-1})));
      assert.ok(found.every(r=>r.length===2));
    });
    await t.test('server statement timeout and terminated connection fail safely',async()=>{
      const slow=await connect();await slow.query('SET statement_timeout=50');
      const timed=createExperimentalVectorStore({config,snapshot,embedder:embedding,client:{query:async args=>{await slow.query('SELECT pg_sleep(1)');return slow.query(args);}}});
      await assert.rejects(timed.verifyGeneration(),/vector_store_failure/);
      const interrupted=await connect(),pid=(await interrupted.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      await control.query('SELECT pg_terminate_backend($1)',[pid]);
      const unavailable=createExperimentalVectorStore({config,client:interrupted,snapshot,embedder:embedding});await assert.rejects(unavailable.verifyGeneration(),/vector_store_failure/);
    });
    await t.test('expanded generation coexists with all original chunk IDs without mixed retrieval',async()=>{
      const release=await loadKnowledgeRelease(),expandedEmbedding=embedder(release.snapshot),expanded=createExperimentalVectorStore({config,client:await connect(),snapshot:release.snapshot,embedder:expandedEmbedding});
      await expanded.stage(await prepareEmbeddingRows(release.snapshot,expandedEmbedding));
      assert.equal((await expanded.verifyGeneration()).count,release.snapshot.chunks.length);assert.equal((await store.verifyGeneration()).count,120);
      const matches=await expanded.search('fixture-search',{eligibleIds:release.snapshot.chunks.slice(0,2).map(c=>c.id),limit:1,threshold:-1});
      assert.equal(matches.length,1);assert.equal(matches[0].metadata.corpusIdentity,release.corpusIdentity);
      assert.notEqual(expanded.embeddingIdentity,store.embeddingIdentity);
    });
    await t.test('full generation validation cost measured, legacy fixture preserved',async()=>{
      const samples=[];for(let i=0;i<5;i++){const now=performance.now();await store.verifyGeneration();samples.push(performance.now()-now);}
      console.log('SQL_VALIDATION_MEASUREMENTS_MS',JSON.stringify(samples));
      assert.equal((await control.query("SELECT marker FROM knowledge_chunks WHERE id='legacy-fixture'")).rows[0].marker,'preserve');
    });
  }finally{await Promise.allSettled(clients.map(c=>c.end()));}
});
