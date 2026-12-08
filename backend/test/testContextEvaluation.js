import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {snapshot} from './helpers/experimentalFixtures.js';
import {measureContext} from '../src/rag/contextEvaluation.js';
test('context fixtures reference real required text and new evaluation parents avoid previous target labels',async()=>{
  const context=JSON.parse(await readFile(new URL('./fixtures/contextRelevance.json',import.meta.url)));
  const original=JSON.parse(await readFile(new URL('./fixtures/metadataRelevance.json',import.meta.url)));
  const priorParents=new Set(original.flatMap(f=>f.relevantParentIds));
  assert.equal(context.fixtures.length,15);
  for(const fixture of context.fixtures){
    const children=snapshot.index.getChildren(fixture.parent);assert.ok(children.length);
    assert.ok(children.some(c=>c.metadata.sectionType===fixture.section));
    assert.ok(fixture.requiredText.every(t=>children.some(c=>c.metadata.sectionType===fixture.section&&c.chunk_text.toLowerCase().includes(t.toLowerCase()))));
    if(fixture.split==='prospective-evaluation')assert.equal(priorParents.has(fixture.parent),false);
  }
});
test('context metrics distinguish parent, section and required-information retention',()=>{
  const chunk=snapshot.index.getChildren('pg-001').find(c=>c.metadata.sectionType==='symptoms-causes');
  const fixture={parent:'pg-001',section:'investigation-evidence',requiredText:['pg_stat_activity']};
  const unit={id:chunk.id,text:chunk.chunk_text,spans:[{start:0,end:chunk.chunk_text.length}],origin:'retrieved'};
  const result=measureContext(fixture,{chunks:[chunk]},{selectedContextUnits:[unit],renderedContext:unit.text,tokenEstimate:1,citationMap:null},snapshot);
  assert.equal(result.retainedRelevantParentCoverage,1);assert.equal(result.retainedLabelledSectionCoverage,0);
  assert.equal(result.requiredEvidenceCoverage,0);assert.equal(result.sourceSpanCorrectness,1);assert.equal(result.citationMappingValidity,null);
});
