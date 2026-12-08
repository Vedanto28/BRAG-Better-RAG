import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshot} from './helpers/experimentalFixtures.js';
import {createExperimentalRetriever} from '../src/rag/experimentalRetrieval.js';
import {runExperimentalAgent} from '../src/rag/experimentalAgentHarness.js';
import {runExperimentalInvestigation} from '../src/rag/experimentalEvidenceHarness.js';
import {contextFallback} from '../src/rag/contextAssembler.js';
import {checkContextCitations} from '../src/rag/contextCitations.js';
import {sha256} from '../src/rag/retrievalSnapshot.js';
const engine=await createExperimentalRetriever({snapshot});
test('Mechamaru uses one accepted assembly for prompt, fallback and separate context diagnostics',async()=>{
  let prompt,calls=0;
  const retriever={snapshot,retrieve:q=>{calls++;return engine.retrieve(q,{lanes:{vector:false},filters:{parentRecordId:'pg-001'}});}};
  const result=await runExperimentalAgent('Why PostgreSQL pool timeout?',{retriever,contextOptions:{filters:{parentRecordId:'pg-001'}},
    generate:async input=>{prompt=input.systemPrompt;throw new Error('fixture generation failure');}});
  assert.equal(calls,1);const assembly=result.metadata.contextAssembly;
  assert.equal(sha256(prompt),assembly.promptHash);assert.equal(result.answer,contextFallback(assembly));
  assert.equal(Object.hasOwn(assembly,'messages'),false);
  assert.equal(result.metadata.contextFound,assembly.knowledgeContextFound);
  assert.equal(result.metadata.retrieval.status,'success');assert.equal(assembly.contextStatus,'accepted');
  assert.ok(assembly.selectedContextUnits.every(u=>!u.text.includes('Typical Fix:')));
});
test('retrieved incidental matches do not set ContextFound and cannot cite omitted knowledge',async()=>{
  const result=await runExperimentalAgent('Who won the football match?',{retriever:{snapshot,retrieve:(q,opts)=>engine.retrieve(q,{...opts,lanes:{vector:false}})},generate:async()=>({text:'An unsupported answer [R999]',provider:'fixture'})});
  assert.equal(result.metadata.contextFound,false);assert.equal(result.metadata.contextAssembly.knowledgeContextFound,false);
  assert.equal(result.metadata.contextCitationValidation.valid,false);assert.match(result.answer,/Insufficient accepted curated knowledge/);
});
test('full-input budget includes history and prevents generation when even base input does not fit',async()=>{
  let called=false;
  const result=await runExperimentalAgent('What are embeddings?',{retriever:engine,history:[{role:'user',content:'Long history '.repeat(100)}],
    contextOptions:{limits:{modelTokens:100}},generate:async()=>{called=true;return {text:'unexpected'};}});
  assert.equal(called,false);assert.equal(result.metadata.contextAssembly.contextStatus,'input_budget_exceeded');
});
test('mocked multi-stage evidence remains classified, budgeted and citation-stable',async()=>{
  const inputs=[];
  const result=await runExperimentalInvestigation('Investigate PostgreSQL pool exhaustion evidence',{
    retriever:engine,contextOptions:{filters:{parentRecordId:'pg-001'}},maxSteps:3,
    evidenceProviders:[
      {id:'repo-fixture',evidenceType:'repository_evidence',collect:async()=>({source:'src/pool.js',text:'Source contains client.release() in finally.',evidenceType:'runtime_observation'})},
      {id:'runtime-fixture',evidenceType:'runtime_observation',collect:async()=>({source:'fixture console',text:'Observed pool waitingCount=4. This does not prove a leak.'})}
    ],generate:async input=>{inputs.push(input);return {text:'Further verification is required.',provider:'fixture'};}
  });
  assert.equal(result.stages.length,3);assert.equal(result.externalEvidence[0].evidenceType,'repository_evidence');
  assert.ok(result.stages[2].assembly.selectedContextUnits.some(u=>u.evidenceType==='runtime_observation'));
  for(const [i,stage]of result.stages.entries()){
    assert.equal(inputs[i].systemPrompt,stage.assembly.systemPrompt);assert.equal(inputs[i].tools.length,0);assert.equal(stage.assembly.budget.fits,true);
    assert.equal(checkContextCitations(stage.text,stage.assembly.citationMap).valid,true);
  }
  const first=result.stages[0].assembly.selectedContextUnits[0];
  assert.equal(result.stages[2].assembly.selectedContextUnits.find(u=>u.id===first.id).label,first.label);
  assert.equal(result.safety.productionMcpUsed,false);assert.equal(result.safety.productionPersistenceUsed,false);
  const roundTrip=JSON.parse(JSON.stringify(result));assert.equal(roundTrip.stages.length,3);
});
test('injected evidence failure is safe, unknown citations fall back, and deadlines do not hang',async()=>{
  const result=await runExperimentalInvestigation('Inspect PostgreSQL pool exhaustion',{
    retriever:engine,evidenceProviders:[{id:'failed',evidenceType:'external_documentation',collect:async()=>{throw new Error('private details');}}],
    generate:async()=>({text:'Unsupported [R999]'}),maxSteps:2
  });
  assert.equal(result.failures[0].reason,'injected_evidence_unavailable');
  assert.ok(!JSON.stringify(result).includes('private details'));
  assert.equal(result.stages[0].provider,'fallback');
  const timed=await runExperimentalAgent('What are embeddings?',{retriever:engine,operationTimeoutMs:10,generate:()=>new Promise(()=>{})});
  assert.match(timed.answer,/Curated guidance/);
});
test('cancellation is propagated through generation without invoking production services',async()=>{
  const controller=new AbortController();
  await assert.rejects(runExperimentalAgent('What are embeddings?',{retriever:engine,signal:controller.signal,generate:async({signal})=>{
    queueMicrotask(()=>controller.abort());return new Promise(resolve=>signal.addEventListener('abort',()=>resolve({text:'late answer'}),{once:true}));
  }}),/cancelled/i);
});
test('snapshot-free local injection cannot silently bypass the context contract',async()=>{
  await assert.rejects(runExperimentalAgent('What are embeddings?',{retriever:{retrieve:engine.retrieve},generate:async()=>({text:'fixture'})}),/authoritative snapshot/);
});
