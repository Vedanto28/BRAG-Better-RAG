import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot } from './helpers/experimentalFixtures.js';
import { createExperimentalRetriever } from '../src/rag/experimentalRetrieval.js';
import { embeddingIdentity } from '../src/rag/experimentalEmbeddings.js';
import { selectContextCandidates } from '../src/rag/contextSelector.js';
import { assembleExperimentalContext } from '../src/rag/contextAssembler.js';
const child=(parent,section)=>snapshot.chunks.find(c=>c.metadata.parentRecordId===parent&&(!section||c.metadata.sectionType===section));
const retrieve=async(query,chunks,options={})=>(await createExperimentalRetriever({snapshot,lexicalSearch:()=>chunks.map(c=>({...c,score:1}))})).retrieve(query,{lanes:{vector:false},...options});

test('empty successful retrieval and unavailable retrieval are distinct from absent knowledge',async()=>{
  const query='banana telescope sonnet',response=await retrieve(query,[]);
  assert.equal(selectContextCandidates({query,retrieval:response,snapshot}).relevanceStatus,'no_relevant_knowledge');
  const unavailable=await (await createExperimentalRetriever({snapshot,lexicalSearch:()=>{throw new Error('fixture');}})).retrieve(query);
  assert.equal(selectContextCandidates({query,retrieval:unavailable,snapshot}).relevanceStatus,'retrieval_unavailable');
});
test('weak incidental matches do not become accepted context',async()=>{
  const query='Who won the football match?',retrieval=await (await createExperimentalRetriever({snapshot})).retrieve(query,{lanes:{vector:false}});
  assert.ok(retrieval.chunks.length);
  const selected=selectContextCandidates({query,retrieval,snapshot});
  assert.equal(selected.candidates.length,0);assert.equal(selected.relevanceStatus,'uncertain_matches');
});
test('a named Error class is a whole-token identifier rather than a weak generic single word',async()=>{
  const query='PayloadTooLargeError',retrieval=await (await createExperimentalRetriever({snapshot})).retrieve(query,{lanes:{vector:false}});
  const selected=selectContextCandidates({query,retrieval,snapshot});
  assert.ok(selected.candidates.some(c=>c.chunk.metadata.parentRecordId==='rest-001'&&c.features.exactErrorIdentifier));
});
test('valid vector matches survive weak lexical overlap; partial retrieval remains visible',async()=>{
  const query='A concept expressed without matching local terms',chunk=child('embeddings-001');
  const vectorStore={corpusIdentity:snapshot.corpusIdentity,embeddingIdentity:embeddingIdentity(snapshot.corpusIdentity),search:async()=>[{...chunk,score:.6}]};
  const engine=await createExperimentalRetriever({snapshot,vectorStore,lexicalSearch:()=>{throw new Error('fixture');}});
  const selected=selectContextCandidates({query,retrieval:await engine.retrieve(query),snapshot});
  assert.equal(selected.candidates[0].gate,'semantic_match');assert.equal(selected.relevanceStatus,'partial_retrieval');
});
test('telemetry recovery validates request binding, filters, source and hashes',async()=>{
  const query='Inspect pg_stat_activity pool exhaustion',chunks=snapshot.index.getChildren('pg-001');
  const engine=await createExperimentalRetriever({snapshot,config:{finalResults:1},lexicalSearch:()=>chunks.map(c=>({...c,score:1}))});
  const filters={parentRecordId:'pg-001'},response=await engine.retrieve(query,{lanes:{vector:false},filters});
  assert.ok(selectContextCandidates({query,retrieval:response,snapshot,filters,gate:false}).candidates.some(c=>c.origin==='telemetry'));
  assert.throws(()=>selectContextCandidates({query:query+' different',retrieval:response,snapshot,filters}),/request_mismatch/);
  assert.throws(()=>selectContextCandidates({query,retrieval:response,snapshot,filters:{category:'wrong'}}),/request_mismatch/);
  for(const key of ['contentHash','metadataHash','source','corpusIdentity']){
    const stale=structuredClone(response);stale.telemetry.candidates.lexical[0][key]='stale';
    assert.throws(()=>selectContextCandidates({query,retrieval:stale,snapshot,filters}),/invalid_context_candidate/);
  }
});
test('selective expansion is complementary, bounded, nonrecursive and never adds fixes to diagnosis',async()=>{
  const query='Investigate PostgreSQL pool exhaustion symptoms and evidence';
  const retrieval=await retrieve(query,[child('pg-001','symptoms-causes')]);
  const selected=selectContextCandidates({query,retrieval,snapshot,expansion:true,maxExpansions:1});
  assert.equal(selected.candidates.filter(c=>c.origin==='expanded').length,1);
  assert.equal(selected.candidates.find(c=>c.origin==='expanded').chunk.metadata.sectionType,'investigation-evidence');
  assert.ok(!selected.candidates.some(c=>c.chunk.metadata.sectionType==='fix-search'));
  const filtered=await retrieve(query,[child('pg-001','symptoms-causes')],{filters:{sectionType:'symptoms-causes'}});
  assert.equal(selectContextCandidates({query,retrieval:filtered,snapshot,filters:{sectionType:'symptoms-causes'},expansion:true}).candidates.length,1);
});
test('remediation expansion requires explicit intent and a selected seed',async()=>{
  const query='Investigate and fix PostgreSQL pool exhaustion';
  const selected=selectContextCandidates({query,retrieval:await retrieve(query,[child('pg-001','symptoms-causes')]),snapshot,expansion:true,maxExpansions:2});
  assert.ok(selected.candidates.some(c=>c.origin==='expanded'&&c.chunk.metadata.sectionType==='fix-search'));
  assert.equal(new Set(selected.candidates.map(c=>c.chunk.id)).size,selected.candidates.length);
});
test('explicit record types, optional diversity and canonical retrieval remain compatible',async()=>{
  const query='What are embeddings?',retrieval=await retrieve(query,[child('embeddings-001')]);const before=structuredClone(retrieval);
  const result=assembleExperimentalContext({query,retrieval,snapshot,selection:{diversity:false}});
  assert.equal(result.selectedContextUnits[0].evidenceType,'curated_general');assert.equal(result.debuggingContext,'');
  assert.deepEqual(retrieval,before);assert.equal(retrieval.status,'success');assert.equal(retrieval.retrievalMethod,'keyword');
});
test('cancellation and invalid snapshots are rejected before context can be assembled',async()=>{
  const query='pool exhaustion',retrieval=await retrieve(query,[child('pg-001','symptoms-causes')]);
  const controller=new AbortController();controller.abort();
  assert.throws(()=>assembleExperimentalContext({query,retrieval,snapshot,signal:controller.signal}),/cancelled/);
  assert.throws(()=>assembleExperimentalContext({query,retrieval,snapshot:{...snapshot}}),/invalid_snapshot/);
  assert.throws(()=>selectContextCandidates({query,retrieval,snapshot,diversity:'false'}),/invalid_selection_configuration/);
});
