import {readFile,writeFile} from 'node:fs/promises';
import {cpus,platform,totalmem} from 'node:os';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {loadMetadataCorpus} from './metadataCorpus.js';
import {buildRetrievalSnapshot} from './retrievalSnapshot.js';
import {buildLexicalIndex} from './lexicalRetrieval.js';
import {filterExperimentalChunks} from './metadataFilters.js';
import {createExperimentalRetriever} from './experimentalRetrieval.js';
import {retrieveKeywordContext} from '../services/keywordRagService.js';
import {assembleExperimentalContext} from './contextAssembler.js';
import {measureContext,summarizeContext} from './contextEvaluation.js';
import {evaluateRanking,summarizeEvaluation,summarizeTimes} from './retrievalEvaluation.js';
import {evaluateContextIntelligence} from './evaluateContext.js';
export async function evaluateFinalIntegration(){
  const dataset=JSON.parse(await readFile(new URL('../../test/fixtures/finalRelevance.json',import.meta.url)));
  const prep=[],index=[];let snapshot;
  for(let i=0;i<5;i++){
    const start=performance.now();snapshot=buildRetrievalSnapshot(await loadMetadataCorpus());prep.push(performance.now()-start);
    const t=performance.now();buildLexicalIndex(snapshot.chunks);index.push(performance.now()-t);
  }
  const engine=await createExperimentalRetriever({snapshot,config:{finalResults:5}});
  const options={lanes:{vector:false},rerank:false,diversity:false};
  const configurations=[
    {id:'A-legacy',depth:3,run:retrieveKeywordContext},
    {id:'B-BM25',depth:5,run:q=>engine.retrieve(q,options)},
    {id:'lexical-reranked',depth:5,run:q=>engine.retrieve(q,{lanes:{vector:false},diversity:false})},
    {id:'lexical-context-complete',depth:5,context:true,run:q=>engine.retrieve(q,{lanes:{vector:false}})},
    {id:'context-without-gate',depth:5,context:true,selection:{gate:false},run:q=>engine.retrieve(q,{lanes:{vector:false}})},
    {id:'context-without-expansion',depth:5,context:true,selection:{expansion:false},run:q=>engine.retrieve(q,{lanes:{vector:false}})},
    {id:'context-without-diversity',depth:5,context:true,selection:{diversity:false},run:q=>engine.retrieve(q,{lanes:{vector:false},diversity:false})},
    {id:'context-without-compression',depth:5,context:true,compression:false,run:q=>engine.retrieve(q,{lanes:{vector:false}})}
  ];
  const results=[];
  for(const config of configurations){
    const rows=[];
    for(const raw of dataset.fixtures){
      const f={...raw,relevantParentIds:raw.relevantParentIds||[raw.parent]};
      const response=await config.run(f.query);
      const assembly=config.context?assembleExperimentalContext({snapshot,retrieval:response,query:f.query,systemInstructions:'Read-only evidence-first investigator.',selection:{expansion:true,...config.selection},compression:config.compression??true}):null;
      const chunks=assembly?assembly.selectedContextUnits.map(u=>snapshot.getChunk(u.id)):response.chunks;
      rows.push({id:f.id,query:f.query,split:f.split,status:response.status,rankings:chunks.map(c=>({id:c.id,parentRecordId:c.metadata.parentRecordId||c.metadata.id})),
        metrics:evaluateRanking(f,chunks,{requestedDepth:config.depth}),
        ...(assembly?{contextMetrics:measureContext(f,response,assembly,snapshot),contextStatus:assembly.contextStatus,selected:assembly.selectedContextUnits.map(u=>({id:u.id,label:u.label,spans:u.spans})),omitted:assembly.omittedUnits}:{} )});
    }
    results.push({id:config.id,results:rows,summaries:Object.fromEntries(['development','final','ambiguous','noRelevant'].map(split=>[split,summarizeEvaluation(rows.filter(r=>r.split===split))])),
      ...(config.context?{contextSummary:Object.fromEntries(['development','final','ambiguous','noRelevant'].map(split=>[split,summarizeContext(rows.filter(r=>r.split===split).map(r=>({metrics:r.contextMetrics})))]))}:{})});
  }
  // Warm all workload variants, then interleave a reproducibly shuffled schedule.
  const queries=dataset.fixtures.slice(0,18).map(f=>f.query),samples={retrieval:[],assembly:[],filter:[],total:[]},stages={};
  const coldStart=performance.now();await engine.retrieve(queries[0],options);const cold=performance.now()-coldStart;
  for(const q of queries){const r=await engine.retrieve(q,options);assembleExperimentalContext({snapshot,retrieval:r,query:q});}
  let seed=731;const random=()=>((seed=(1664525*seed+1013904223)>>>0)/2**32);
  const schedule=Array.from({length:180},(_,i)=>({q:queries[i%queries.length],diversity:i%2===0}));
  for(let i=schedule.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[schedule[i],schedule[j]]=[schedule[j],schedule[i]];}
  const variants={diversity:[],withoutDiversity:[]};
  for(const job of schedule){
    const start=performance.now(),response=await engine.retrieve(job.q,{lanes:{vector:false}}),retrieved=performance.now();
    const assembled=assembleExperimentalContext({snapshot,retrieval:response,query:job.q,selection:{diversity:job.diversity,expansion:true}}),done=performance.now();
    samples.retrieval.push(retrieved-start);samples.assembly.push(done-retrieved);samples.total.push(done-start);variants[job.diversity?'diversity':'withoutDiversity'].push(done-retrieved);
    for(const [stage,time]of Object.entries(response.telemetry.timings))(stages[stage]||=[]).push(time);
    const t=performance.now();filterExperimentalChunks(snapshot.chunks,{recordType:'diagnostic'});samples.filter.push(performance.now()-t);
    if(!assembled.budget.fits)throw new Error('Unexpected benchmark budget rejection');
  }
  const environment={node:process.version,platform:platform(),cpu:cpus()[0]?.model,logicalCpus:cpus().length,memoryBytes:totalmem()};
  const blocked=['Actual Gemini embeddings, vector/hybrid semantic quality and generation: dedicated non-production key not yet created.','Live MCP and independently reviewed answer-level faithfulness.'];
  return {evaluation:{version:'phase3e-final-source-targets-v1',corpusIdentity:snapshot.corpusIdentity,environment,annotationPolicy:dataset.annotationPolicy,
    labelsExhaustive:false,independentHumanReview:false,semanticVectorQualityMeasured:false,depthConvention:'First K chunks and first K unique parents reported separately; depth 3 legacy and depth 5 experimental. Context results may be shallower due to budgets.',results,blocked},
    performance:{version:'phase3e-performance-v1',environment,corpusIdentity:snapshot.corpusIdentity,warmups:18,scheduleSeed:731,samples:180,order:'Deterministically shuffled query/diversity combinations, alternating variants before shuffle',
      preparation:summarizeTimes(prep),index:summarizeTimes(index),coldRetrievalMs:cold,timings:Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,summarizeTimes(v)])),stages:Object.fromEntries(Object.entries(stages).map(([k,v])=>[k,summarizeTimes(v)])),
      diversityAblation:Object.fromEntries(Object.entries(variants).map(([k,v])=>[k,summarizeTimes(v)])),
      limitations:'Local lexical/context workload; no provider, MCP or persistence latency included. Windows timings are not directly comparable to hosted Linux SQL timings. Historical context p95 used a different loop; no controlled end-to-end speedup claim.',blocked}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const report=await evaluateFinalIntegration();
  if(process.argv.includes('--write')){
    for(const [name,value]of Object.entries(report))await writeFile(new URL(`../../../docs/rag-2.0/phase-3e-${name}.json`,import.meta.url),JSON.stringify(value,null,2)+'\n');
    const regression=await evaluateContextIntelligence();regression.version='phase3e-context-regression-v1';
    regression.blocked=report.evaluation.blocked;
    for(const result of regression.results)for(const row of result.rows)row.selected=row.selected.map(({text,...reference})=>reference);
    await writeFile(new URL('../../../docs/rag-2.0/phase-3e-context-regression.json',import.meta.url),JSON.stringify(regression)+'\n');
  }
  console.log(JSON.stringify({configurations:report.evaluation.results.map(r=>({id:r.id,final:r.summaries.final,context:r.contextSummary?.final})),performance:report.performance},null,2));
}
