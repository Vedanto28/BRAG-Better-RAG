import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot } from './helpers/experimentalFixtures.js';
import { createExperimentalRetriever } from '../src/rag/experimentalRetrieval.js';
import { runExperimentalAgent } from '../src/rag/experimentalAgentHarness.js';

test('actual selected diagnostic text reaches LLM input without full parent expansion', async () => {
  const child = snapshot.chunks.find(c => c.metadata.parentRecordId === 'pg-001' && c.metadata.sectionType === 'investigation-evidence');
  const engine = await createExperimentalRetriever({ snapshot, lexicalSearch: () => [{ ...child, score: 1 }] });
  const retriever = { snapshot, retrieve: q => engine.retrieve(q, { lanes: { vector: false }, rerank: false }) };
  let prompt;
  const result = await runExperimentalAgent('Why PostgreSQL pool timeout?', { retriever, generate: async input => {
    prompt = input.systemPrompt;
    return { text: 'Curated guidance requires repository verification.', provider: 'fixture' };
  } });
  const payloads=prompt.split('\n').filter(line=>line.startsWith('{"source":')).map(line=>JSON.parse(line));
  assert.ok(payloads.some(p=>p.text===child.chunk_text));
  assert.ok(!prompt.includes(child.metadata.typicalFix));
  assert.ok(!prompt.includes('undefined: undefined'));
  assert.match(prompt, /curated|hypothes/i);
  assert.ok(result);
});

test('experimental generation fallback uses selected section rather than inherited causes or fixes', async () => {
  const child = snapshot.chunks.find(c => c.metadata.parentRecordId === 'pg-001' && c.metadata.sectionType === 'investigation-evidence');
  const engine = await createExperimentalRetriever({ snapshot, lexicalSearch: () => [{ ...child, score: 1 }] });
  const result = await runExperimentalAgent('Why PostgreSQL pool timeout?', {
    retriever: { snapshot, retrieve: q => engine.retrieve(q, { lanes: { vector: false } }) },
    generate: async () => { throw new Error('fixture generation failure'); }
  });
  const text = JSON.stringify(result);
  assert.match(text, /not observed repository evidence/);
  assert.ok(text.includes('pg_stat_activity'));
  assert.ok(!text.includes(child.metadata.typicalFix));
});

test('local harness requires explicit generation dependency and cannot implicitly call providers', async () => {
  await assert.rejects(runExperimentalAgent('hello', {}), /explicit/);
});

test('selected general knowledge reaches prompt with explicit general classification',async()=>{
  const child=snapshot.chunks.find(c=>c.metadata.parentRecordId==='embeddings-001');
  const engine=await createExperimentalRetriever({snapshot,lexicalSearch:()=>[{...child,score:1}]});
  let prompt;
  await runExperimentalAgent('What are embeddings?',{
    retriever:{snapshot,retrieve:q=>engine.retrieve(q,{lanes:{vector:false}})},
    generate:async({systemPrompt})=>{
      prompt=systemPrompt;
      return {text:'Fixture general response.',provider:'fixture'};
    }
  });
  const payloads=prompt.split('\n').filter(line=>line.startsWith('{"source":')).map(line=>JSON.parse(line));
  assert.ok(payloads.some(p=>p.text===child.chunk_text));assert.match(prompt,/General knowledge \(curated reference, not observed evidence\)/);
});

test('local experimental harness refuses tool investigations rather than invoking configured production services',async()=>{
  const engine=await createExperimentalRetriever({snapshot});
  let called=false;
  await assert.rejects(runExperimentalAgent('Inspect this repository configuration',{
    retriever:{snapshot,retrieve:q=>engine.retrieve(q,{lanes:{vector:false}})},
    generate:async()=>{called=true;return {text:'unexpected'};}
  }),/does not run repository or MCP/);
  assert.equal(called,false);
});
