import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot } from './helpers/experimentalFixtures.js';
import { embeddingIdentity } from '../src/rag/experimentalEmbeddings.js';
import { fuseExperimental, rerankExperimental, selectExperimental } from '../src/rag/experimentalRanking.js';
import { createExperimentalRetriever } from '../src/rag/experimentalRetrieval.js';
import { DEFAULT_RERANK_WEIGHTS } from '../src/rag/experimentalRanking.js';

const child=(parent,section='record')=>snapshot.chunks.find(c=>c.metadata.parentRecordId===parent&&c.metadata.sectionType===section);
const candidate=(chunk,score=0.9)=>({...chunk,score});
const store=search=>({corpusIdentity:snapshot.corpusIdentity,embeddingIdentity:embeddingIdentity(snapshot.corpusIdentity),search});
test('weighted RRF deduplicates each lane before assigning ranks and rejects inconsistent candidates',()=>{
  const a=candidate(snapshot.chunks[0]),b=candidate(snapshot.chunks[1]);
  const fused=fuseExperimental(snapshot,[a,a,b],[b,b]);
  assert.equal(fused[0].id,b.id);assert.equal(fused.length,2);
  assert.equal(fused[0].fusedScore,1.2/62+1/61);
  const invalid=structuredClone(a);invalid.metadata.metadataHash='stale';
  assert.throws(()=>fuseExperimental(snapshot,[invalid],[]));
  assert.deepEqual(fuseExperimental(snapshot,[a,b],[],{vectorWeight:0,lexicalWeight:1}),[]);
  assert.deepEqual(fuseExperimental(snapshot,[a,b],[b,a],{vectorWeight:1,lexicalWeight:1}).map(c=>c.id),[a.id,b.id].sort());
});
test('reranking features are bounded, independently weighted and do not represent confidence',()=>{
  const candidates=fuseExperimental(snapshot,[],snapshot.lexical.search('40P01'));
  const ranked=rerankExperimental('40P01',candidates);
  for(const item of ranked){assert.ok(item.rankingScore>=0&&item.rankingScore<=1);for(const key of Object.keys(DEFAULT_RERANK_WEIGHTS))assert.ok(item.rankingFeatures[key]>=0&&item.rankingFeatures[key]<=1);}
  const ablated=rerankExperimental('40P01',candidates,{weights:{...DEFAULT_RERANK_WEIGHTS,exactIdentifierMatch:0}});
  assert.ok(ablated.length===ranked.length);
  assert.equal(rerankExperimental('40P01',candidates,{enabled:false})[0].rankingScore,candidates[0].fusedScore);
});
test('diversity is soft and complementary sibling sections can both survive',()=>{
  const a=child('pg-001','symptoms-causes'),b=child('pg-001','investigation-evidence'),c=child('auth-005','symptoms-causes');
  const ranked=[{...a,rankingScore:1},{...b,rankingScore:0.99},{...c,rankingScore:0.5}];
  assert.deepEqual(selectExperimental(ranked,{limit:3}).selected.slice(0,2).map(c=>c.id),[a.id,b.id]);
  const close=ranked.map((c,i)=>({...c,rankingScore:1-i*0.01}));
  assert.equal(selectExperimental(close,{limit:3}).selected[1].id,c.id);
  const duplicates=selectExperimental([ranked[0],ranked[0],{...ranked[0],id:'duplicate-text'},ranked[1]],{limit:3});
  assert.equal(duplicates.selected.length,2);assert.equal(duplicates.suppressed.length,2);
});
test('vector-only, lexical-only, hybrid and legitimate empty lane combinations',async()=>{
  const sample=candidate(child('pg-001','investigation-evidence'));
  for(const [vector,lexical,method]of [[[sample],[],'vector'],[[],[sample],'keyword'],[[sample],[sample],'hybrid'],[[],[],'none']]){
    const retriever=await createExperimentalRetriever({snapshot,vectorStore:store(async()=>vector),lexicalSearch:async()=>lexical});
    const result=await retriever.retrieve('pool');assert.equal(result.retrievalMethod,method);assert.equal(result.status,method==='none'?'empty':'success');
  }
});
test('symmetric fallback, both-lane failure and safe reasons never expose exception details',async()=>{
  const sample=candidate(snapshot.chunks[0]);
  const fail=async()=>{throw new Error('private database connection details');};
  for(const [v,l,method]of [[fail,async()=>[sample],'keyword'],[async()=>[sample],fail,'vector'],[fail,fail,'none']]){
    const retriever=await createExperimentalRetriever({snapshot,vectorStore:store(v),lexicalSearch:l});
    const result=await retriever.retrieve('pool');assert.equal(result.status,'degraded');assert.equal(result.retrievalMethod,method);
    assert.ok(!JSON.stringify(result).includes('private database'));
  }
});
test('stale lane generation, timeouts, cancellation and invalid inputs are explicit',async()=>{
  const retriever=await createExperimentalRetriever({snapshot,vectorStore:{...store(async()=>[]),corpusIdentity:'stale'}});
  assert.equal((await retriever.retrieve('pool')).fallbackReason,'corpus_mismatch');
  const slow=await createExperimentalRetriever({snapshot,config:{laneTimeoutMs:5,queryTimeoutMs:20},vectorStore:store(()=>new Promise(()=>{})),lexicalSearch:()=>new Promise(()=>{})});
  const timeout=await slow.retrieve('pool');assert.equal(timeout.status,'degraded');assert.match(timeout.fallbackReason,/query_timeout/);
  const normal=await createExperimentalRetriever({snapshot});
  assert.equal((await normal.retrieve('')).status,'empty');assert.equal((await normal.retrieve(null)).fallbackReason,'invalid_query');
  const controller=new AbortController();controller.abort();assert.equal((await normal.retrieve('pool',{signal:controller.signal})).fallbackReason,'query_cancelled');
});
test('candidate limits are independent and filters never broaden during fallback',async()=>{
  let vectorLimit,eligible;
  const retriever=await createExperimentalRetriever({snapshot,config:{vectorCandidates:8,lexicalCandidates:7,rerankCandidates:9,finalResults:2},vectorStore:store(async(q,opts)=>{vectorLimit=opts.limit;eligible=opts.eligibleIds;return eligible.map(id=>candidate(snapshot.getChunk(id)));})});
  const result=await retriever.retrieve('PostgreSQL connection pool',{filters:{parentRecordId:'pg-001'}});
  assert.equal(vectorLimit,8);assert.equal(eligible.length,3);assert.ok(result.chunks.length<=2);
  assert.ok(result.telemetry.candidates.vector.length<=8);assert.ok(result.telemetry.candidates.lexical.length<=7);assert.ok(result.telemetry.candidates.reranked.length<=9);
  assert.ok(result.chunks.every(c=>c.metadata.parentRecordId==='pg-001'));
  const empty=await retriever.retrieve('pool',{filters:{technology:'not-a-real-label'}});assert.equal(empty.fallbackReason,'no_eligible_chunks');assert.equal(empty.status,'empty');
});
test('invalid candidate hash fails one lane without combining unvalidated or legacy records',async()=>{
  const stale=structuredClone(candidate(snapshot.chunks[0]));stale.chunk_text='stale';
  const retriever=await createExperimentalRetriever({snapshot,vectorStore:store(async()=>[stale])});
  const result=await retriever.retrieve('pool');assert.equal(result.telemetry.lanes.vector.status,'failed');
  assert.ok(result.chunks.every(c=>c.metadata.corpusIdentity===snapshot.corpusIdentity));
});

test('forged snapshot objects cannot bypass authoritative construction',async()=>{
  await assert.rejects(createExperimentalRetriever({snapshot:{...snapshot}}),/invalid_snapshot/);
});

test('embedding, database and cancellation causes remain distinguishable without exception messages',async()=>{
  for(const reason of ['embedding_failure','invalid_embedding','vector_store_failure','incomplete_vector_generation']) {
    const retriever=await createExperimentalRetriever({snapshot,vectorStore:store(async()=>{throw Object.assign(new Error('private'),{code:reason});})});
    const result=await retriever.retrieve('pool');
    assert.equal(result.fallbackReason,`vector:${reason}`);assert.equal(result.status,'degraded');assert.ok(result.chunks.length);
  }
  const controller=new AbortController();let aborted=false;
  const retriever=await createExperimentalRetriever({snapshot,vectorStore:store(async(q,{signal})=>new Promise(resolve=>{
    signal.addEventListener('abort',()=>{aborted=true;resolve([]);},{once:true});
    queueMicrotask(()=>controller.abort());
  }))});
  assert.equal((await retriever.retrieve('pool',{signal:controller.signal})).fallbackReason,'query_cancelled');
  assert.equal(aborted,true);
});

test('every explicit filter uses equivalent lane eligibility before candidate selection',async()=>{
  const target=child('pg-001','investigation-evidence');
  const filters={technology:target.metadata.applicability.technology,versionScope:target.metadata.applicability.versionScope,
    category:target.category,recordType:'diagnostic',sectionType:'investigation-evidence',source:target.source,
    parentRecordId:'pg-001',corpusIdentity:snapshot.corpusIdentity};
  let vectorIds,lexicalIds;
  const retriever=await createExperimentalRetriever({snapshot,
    vectorStore:store(async(q,{eligibleIds})=>{vectorIds=eligibleIds;return eligibleIds.map(id=>candidate(snapshot.getChunk(id)));}),
    lexicalSearch:(q,{eligibleIds})=>{lexicalIds=eligibleIds;return eligibleIds.map(id=>candidate(snapshot.getChunk(id)));}});
  const response=await retriever.retrieve('pool',{filters});
  assert.deepEqual(vectorIds,[target.id]);assert.deepEqual(lexicalIds,vectorIds);assert.equal(response.chunks[0].id,target.id);
  const ranked=rerankExperimental('pool',fuseExperimental(snapshot,[],[candidate(target)]),{explicitFilters:true,unknownApplicabilityIds:[target.id]});
  assert.equal(ranked[0].rankingFeatures.applicability,0);
});
