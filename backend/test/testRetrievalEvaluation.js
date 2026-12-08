import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { evaluateRanking, summarizeTimes, validatePartitions } from '../src/rag/retrievalEvaluation.js';
const c = (id,parentRecordId,sectionType='fix-search') => ({id,metadata:{parentRecordId,sectionType},chunk_text:'abc'});
const f = {relevantParentIds:['a','b'],sectionLabels:[{parentRecordId:'a',sectionType:'fix-search'}]};
test('evaluation deduplicates parents while reporting chunk and unique-parent K separately',()=>{
  const result=evaluateRanking(f,[c('x1','x'),c('x2','x'),c('a1','a'),c('b1','b')],{requestedDepth:5,completeParentLabels:true});
  assert.equal(result.reciprocalRank,1/2); assert.equal(result.chunkReciprocalRank,1/3);
  assert.equal(result.parentPrecision,2/3);assert.equal(result.parentRecall,1);assert.equal(result.duplicateParentRate,.25);
  assert.equal(result.sectionHitAt3,1);assert.equal(result.contextCharacters,12);
});
test('incomplete judgments never masquerade as recall, precision or nDCG; unavailable depth is null',()=>{
  const result=evaluateRanking(f,[c('a1','a')],{requestedDepth:3});
  assert.equal(result.parentPrecision,null);assert.equal(result.parentRecall,null);assert.equal(result.nDCG,null);
  assert.equal(result.candidateRecall,null);assert.equal(result.candidateTargetCoverage,.5);assert.equal(result.firstKChunks.hitAt5,null);
});
test('graded nDCG and no-relevant false retrieval are computed only with explicit judgments',()=>{
  const result=evaluateRanking(f,[c('a1','a'),c('b1','b')],{requestedDepth:3,gradedJudgments:{a:2,b:1}});
  assert.equal(result.nDCG,1);
  assert.equal(evaluateRanking({relevantParentIds:[],parentLabelStatus:'reviewed-no-relevant'},[c('x','x')],{requestedDepth:3}).falseRetrieval,1);
  assert.deepEqual(summarizeTimes([1,2,3,4,100]),{samples:5,medianMs:3,p95Ms:100});
});
test('all original fixtures are partitioned without shared-parent or topic leakage',async()=>{
  const fixtures=JSON.parse(await readFile(new URL('./fixtures/metadataRelevance.json',import.meta.url)));
  const partitions=JSON.parse(await readFile(new URL('./fixtures/retrievalEvaluationPartitions.json',import.meta.url)));
  assert.equal(validatePartitions(fixtures,partitions).size,30);
  const bad=structuredClone(partitions);bad.development=bad.development.filter(id=>id!=='meta-11');bad.heldOut.push('meta-11');
  assert.throws(()=>validatePartitions(fixtures,bad),/leakage/);
});
