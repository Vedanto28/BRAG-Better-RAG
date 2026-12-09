import {readFile,writeFile} from 'node:fs/promises';
import {cpus,platform} from 'node:os';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {loadKnowledgeRelease,reviewDuplicateKnowledge} from './knowledgeRelease.js';
import {createLocalAnswerEngine} from './localAnswerEngine.js';
import {createSnapshotLoader} from './retrievalSnapshot.js';
import {retrieveKeywordContext} from '../services/keywordRagService.js';
import {summarizeTimes} from './retrievalEvaluation.js';
import {planKnowledgeEmbeddings} from './knowledgeEmbeddingPlan.js';
import {answerSourceText} from './answerSource.js';
const parent=c=>c.metadata.parentRecordId||c.metadata.id;
const mean=values=>values.length?values.reduce((n,v)=>n+v,0)/values.length:null;
function ranking(f,chunks){const parents=[...new Set(chunks.map(parent))],rank=parents.findIndex(id=>f.relevantParentIds.includes(id));return {hitAt1:Number(f.relevantParentIds.includes(parents[0])),hitAt3:Number(parents.slice(0,3).some(id=>f.relevantParentIds.includes(id))),mrr:rank<0?0:1/(rank+1)};}
export async function evaluateKnowledgeIntelligence(){
  const regression=JSON.parse(await readFile(new URL('../../test/fixtures/knowledgeIntelligenceEvaluation.json',import.meta.url),'utf8'));
  const fresh=JSON.parse(await readFile(new URL('../../test/fixtures/knowledgeIntelligenceFinal.json',import.meta.url),'utf8'));
  const dataset={...regression,fixtures:[...regression.fixtures,...fresh.fixtures.map(f=>({...f,split:'prospective-final'}))]};
  globalThis.gc?.();const before=process.memoryUsage(),started=performance.now(),release=await loadKnowledgeRelease(),loaded=performance.now();globalThis.gc?.();
  const afterRelease=process.memoryUsage(),indexStart=performance.now(),engine=createLocalAnswerEngine(release),indexed=performance.now();globalThis.gc?.();const afterIndex=process.memoryUsage();
  const original=await createSnapshotLoader()();
  const configurations=[
    {id:'A-legacy-88',run:async q=>(await retrieveKeywordContext(q)).chunks},
    {id:'B-phase3-lexical-120',run:q=>original.lexical.search(q,{limit:3})},
    {id:'C-expanded-lexical',run:q=>release.snapshot.lexical.search(q,{limit:3})},
    {id:'D-question-answer-index',run:q=>{
      const seen=new Set(),chunks=[];
      for(const row of engine.index.search(q).slice(0,3))for(const ref of row.answer.refs){const text=answerSourceText(release.getRecord(ref.parentRecordId),ref).slice(ref.start,ref.end),c=release.snapshot.index.getChildren(ref.parentRecordId).find(c=>c.chunk_text.includes(text));if(c&&!seen.has(c.id)){seen.add(c.id);chunks.push(c);}}
      return chunks;
    }}
  ];
  const results=[];
  for(const config of configurations){
    const rows=[];
    for(const f of dataset.fixtures){const t=performance.now(),chunks=await config.run(f.query);rows.push({id:f.id,split:f.split,query:f.query,rankings:chunks.map(c=>({id:c.id,parentRecordId:parent(c),score:c.score??null})),latencyMs:performance.now()-t,metrics:ranking(f,chunks),requiredFactRetention:f.requiredFacts.length?mean(f.requiredFacts.map(fact=>Number(chunks.some(c=>c.chunk_text.includes(fact))))):null});}
    results.push({id:config.id,rows,summary:Object.fromEntries([...new Set(rows.map(r=>r.split))].map(split=>{const subset=rows.filter(r=>r.split===split&&dataset.fixtures.find(f=>f.id===r.id).relevantParentIds.length);return [split,{queries:subset.length,hitAt1:mean(subset.map(r=>r.metrics.hitAt1)),hitAt3:mean(subset.map(r=>r.metrics.hitAt3)),mrr:mean(subset.map(r=>r.metrics.mrr)),requiredFactRetention:mean(subset.map(r=>r.requiredFactRetention).filter(v=>v!==null))}];}))});
  }
  const local=[];let networkCalls=0;const priorFetch=globalThis.fetch;
  globalThis.fetch=()=>{networkCalls++;throw new Error('Evaluation forbids external transport');};
  try{for(const f of dataset.fixtures){const count=networkCalls,t=performance.now(),response=engine.answer(f.query),accepted=response.metadata.localAnswer.decision==='local_answer_accepted',units=response.metadata.contextAssembly.selectedContextUnits;
    const parentFound=units.some(u=>f.relevantParentIds.includes(u.provenance.parentRecordId)),factRetention=f.requiredFacts.length?mean(f.requiredFacts.map(fact=>Number(response.answer.includes(fact)))):null;
    local.push({id:f.id,split:f.split,query:f.query,expectedDecision:f.expectedDecision,decision:response.metadata.localAnswer.decision,reason:response.metadata.localAnswer.reason,accepted,
      decisionAgreement:response.metadata.localAnswer.decision===f.expectedDecision,targetAgreement:accepted?f.expectedDecision==='local_answer_accepted'&&parentFound&&factRetention===1:null,
      requiredFactRetention:accepted?factRetention:null,parentFound:accepted?parentFound:null,zeroExternalCalls:networkCalls===count&&response.metadata.localAnswer.zeroExternalCalls,
      citationValid:response.metadata.contextCitationValidation.valid,latencyMs:performance.now()-t,answer:response.answer,
      selected:units.map(u=>({id:u.id,parentRecordId:u.provenance.parentRecordId,label:u.label,spans:u.spans})),sourceSpansValid:units.every(u=>u.text===u.spans.map(s=>release.snapshot.getChunk(u.id).chunk_text.slice(s.start,s.end)).join('\n'))});
  }}finally{globalThis.fetch=priorFetch;}
  function localSummary(rows){const accepted=rows.filter(r=>r.accepted),routine=rows.filter(r=>r.expectedDecision==='local_answer_accepted');return {queries:rows.length,routineQueries:routine.length,accepted:accepted.length,
    routineAcceptanceRate:routine.length?accepted.filter(r=>r.expectedDecision==='local_answer_accepted').length/routine.length:null,
    acceptedTargetAgreement:mean(accepted.map(r=>Number(r.targetAgreement))),incorrectDirectAnswers:accepted.filter(r=>!r.targetAgreement).length,
    decisionAgreement:mean(rows.map(r=>Number(r.decisionAgreement))),zeroExternalCallRateAmongAccepted:mean(accepted.map(r=>Number(r.zeroExternalCalls))),citationMappingValidity:mean(accepted.map(r=>Number(r.citationValid))),sourceSpanValidity:mean(accepted.map(r=>Number(r.sourceSpansValid))),
    rejectedRoutine:rows.filter(r=>!r.accepted&&r.expectedDecision==='local_answer_accepted').map(r=>({id:r.id,reason:r.reason})),boundaryMismatches:rows.filter(r=>r.expectedDecision!=='local_answer_accepted'&&!r.decisionAgreement).map(r=>({id:r.id,expected:r.expectedDecision,actual:r.decision}))};}
  const variants={uncached:createLocalAnswerEngine(release),cached:createLocalAnswerEngine(release,{cacheSize:64})},times={uncached:[],cached:[],renderOnly:[]};
  const workload=release.answers.slice(0,24).map(a=>a.question);for(const e of Object.values(variants))for(const q of workload)e.answer(q);
  let seed=401;const schedule=Array.from({length:240},(_,i)=>({variant:i%2?'cached':'uncached',query:workload[Math.floor(i/2)%workload.length]}));
  for(let i=schedule.length-1;i>0;i--){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const j=seed%(i+1);[schedule[i],schedule[j]]=[schedule[j],schedule[i]];}
  for(const job of schedule){const t=performance.now();variants[job.variant].answer(job.query);times[job.variant].push(performance.now()-t);}
  const preparation=[],stageSamples={};for(let i=0;i<5;i++){const t=performance.now(),r=await loadKnowledgeRelease();preparation.push(performance.now()-t);for(const [key,value]of Object.entries(r.report.timings))(stageSamples[key]||=[]).push(value);}
  const synthetic=Array.from({length:1540},(_,i)=>({id:`stress:${i}`,content:`group${i%21} concept${i} controlled synthetic duplicate-check fixture shared topic item${i%97}`}));
  const stressStart=performance.now(),stress=reviewDuplicateKnowledge(synthetic),stressMs=performance.now()-stressStart;
  const stats={...release.report,releaseIdentity:release.releaseIdentity,corpusIdentity:release.corpusIdentity,baseline:{parents:88,chunks:120},domains:Object.fromEntries([...new Set(release.records.filter(r=>r.domain).map(r=>r.domain))].map(d=>[d,{newParents:release.records.filter(r=>r.domain===d).length}])),inheritedLegacyParentsWithoutNewDomainAssignment:88,
    coverageTargets:{parents:1540,actualParents:release.report.parentCount,parentShortfall:1540-release.report.parentCount,questionPhrasings:5000,actualQuestionPhrasings:release.report.questionVariations,questionShortfall:5000-release.report.questionVariations},independentHumanReview:false};
  return {stats,sources:{newlyReviewed:release.sources.filter(s=>s.status==='reviewed'),quarantined:release.sources.filter(s=>s.status!=='reviewed'),inheritedAnswerSources:24,independentHumanReview:false},
    evaluation:{version:'phase4-local-evaluation-v1',releaseIdentity:release.releaseIdentity,annotationPolicy:dataset.policy,reviewStatus:dataset.reviewStatus,results,
      local:{id:'E-local-sufficiency',rows:local,summary:Object.fromEntries([...new Set(local.map(r=>r.split))].map(split=>[split,localSummary(local.filter(r=>r.split===split))]))},
      partitionStatus:{development:'Development/source regression',locked:'Previously inspected initial smoke data; regression only',prospectiveFinal:fresh.reviewStatus},
      limitations:['Parent targets for newly added knowledge are unavailable to A/B by construction; their zero target hits are coverage differences, not an apples-to-apples ranking improvement.','Required-fact retention and target agreement are automated checks against source-authored expectations, not independent factual correctness adjudication.','No exhaustive precision/recall or graded nDCG judgments.','No live embeddings, generation or MCP.'],networkCalls},
    performance:{environment:{node:process.version,platform:platform(),cpu:cpus()[0]?.model,logicalCpus:cpus().length},releaseIdentity:release.releaseIdentity,
      coldLoadMs:loaded-started,qaIndexBuildMs:indexed-indexStart,load:summarizeTimes(preparation),stages:Object.fromEntries(Object.entries(stageSamples).map(([k,v])=>[k,summarizeTimes(v)])),
      localResponses:Object.fromEntries(Object.entries(times).filter(([,v])=>v.length).map(([k,v])=>[k,summarizeTimes(v)])),warmupPerVariant:24,order:'Seed 401 shuffled interleaving, 120 cases per variant',
      memory:{before,afterRelease,afterIndex,gcAvailable:typeof globalThis.gc==='function',releaseHeapDelta:afterRelease.heapUsed-before.heapUsed,indexHeapDelta:afterIndex.heapUsed-afterRelease.heapUsed,limitation:'Process heap deltas are approximate retained allocations, not an exact exclusive object-size measurement.'},
      syntheticDuplicateStress:{records:1540,comparisons:stress.comparisons,nearPairs:stress.near.length,latencyMs:stressMs,synthetic:true,countsAsKnowledge:false},
      limitation:'Local lexical and answer processing only. No provider latency or paid-provider cost measured.'},embeddingPlan:planKnowledgeEmbeddings(release,{previousManifest:original.manifest})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const report=await evaluateKnowledgeIntelligence();
  if(process.argv.includes('--write'))for(const [name,value]of Object.entries(report))await writeFile(new URL(`../../../docs/rag-2.0/phase-4-${name}.json`,import.meta.url),JSON.stringify(value)+'\n');
  console.log(JSON.stringify({counts:report.stats,local:report.evaluation.local.summary,performance:report.performance},null,2));
}
