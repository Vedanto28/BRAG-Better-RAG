import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot } from './helpers/experimentalFixtures.js';
import { tokenizeTechnical, technicalIdentifiers, buildLexicalIndex } from '../src/rag/lexicalRetrieval.js';
import { filterExperimentalChunks } from '../src/rag/metadataFilters.js';

test('technical tokenization preserves codes, API names, paths and short tokens',()=>{
  const tokens=tokenizeTechnical('SQLSTATE 40P01 EADDRINUSE ECONNRESET JWT HTTP 401 jwt.verify client.release() pg_stat_activity package.json Access-Control-Allow-Origin npm ci Express 4 Express 5');
  for(const token of ['sqlstate','40p01','eaddrinuse','econnreset','jwt','http','401','jwt.verify','client.release()','pg_stat_activity','package.json','access-control-allow-origin','npm','ci','express','4','5'])assert.ok(tokens.includes(token),token);
  assert.ok(technicalIdentifiers('HTTP 401 Express 5 npm ci').includes('http 401'));
  assert.deepEqual(technicalIdentifiers('EADDRINUSE JWT 40P01'),technicalIdentifiers('eaddrinuse jwt 40p01'));
});
test('BM25 is corpus-aware, normalizes length, ignores repeated query terms and ties deterministically',()=>{
  const base=snapshot.chunks[0];
  const docs=[{...base,id:'a',metadata:{...base.metadata,searchable:{parent:{title:'Reference',keywords:[]},section:{text:'pool pool'}}}},
    {...base,id:'b',metadata:{...base.metadata,searchable:{parent:{title:'Reference',keywords:[]},section:{text:'pool '+ 'irrelevant '.repeat(50)}}}}];
  const index=buildLexicalIndex(docs);
  assert.equal(index.search('pool')[0].id,'a');
  assert.deepEqual(index.search('pool pool pool'),index.search('pool'));
  assert.deepEqual(index.search('the and is'),[]);
  assert.deepEqual(buildLexicalIndex([docs[0],{...docs[0],id:'c'}]).search('pool').map(c=>c.id),['a','c']);
});
test('section-specific query ranks the investigation sibling over fixes without parent suffix pollution',()=>{
  const eligibleIds=snapshot.index.getChildren('pg-001').map(c=>c.id);
  const results=snapshot.lexical.search('Inspect pg_stat_activity idle in transaction',{eligibleIds,limit:3});
  assert.equal(results[0].metadata.sectionType,'investigation-evidence');
  assert.ok(results[0].lexicalFeatures.localCoverage>0);
});
test('exact identifiers are local features and unrelated parent-only keywords cannot summon a sibling',()=>{
  const docs=snapshot.chunks.map(c=>({...c,metadata:{...c.metadata,searchable:{...c.metadata.searchable,parent:{...c.metadata.searchable.parent,keywords:['PARENT_ONLY_MARKER']}}}}));
  assert.deepEqual(buildLexicalIndex(docs).search('PARENT_ONLY_MARKER'),[]);
  const matches=snapshot.lexical.search('40P01');
  assert.equal(matches[0].metadata.parentRecordId,'pg-002');
  assert.ok(matches[0].lexicalFeatures.exactIdentifierMatch>0);
});
test('explicit filters determine lexical eligibility before candidate limit; no guessed aliases',()=>{
  const eligible=filterExperimentalChunks(snapshot.chunks,{parentRecordId:'pg-001',sectionType:'fix-search'}).matches;
  const result=snapshot.lexical.search('client.release() pool.query()',{eligibleIds:eligible.map(c=>c.id),limit:1});
  assert.equal(result[0].metadata.sectionType,'fix-search');
  assert.equal(result.length,1);
  assert.deepEqual(snapshot.lexical.search('40P01',{eligibleIds:[]}),[]);
});
