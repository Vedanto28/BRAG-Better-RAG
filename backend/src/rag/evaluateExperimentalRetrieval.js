import { readFile, writeFile } from 'node:fs/promises';
import { cpus, platform, release, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { loadMetadataCorpus } from './metadataCorpus.js';
import { buildRetrievalSnapshot } from './retrievalSnapshot.js';
import { buildLexicalIndex } from './lexicalRetrieval.js';
import { createExperimentalRetriever } from './experimentalRetrieval.js';
import { DEFAULT_RERANK_WEIGHTS } from './experimentalRanking.js';
import { evaluateRanking, summarizeEvaluation, summarizeTimes, validatePartitions } from './retrievalEvaluation.js';
import { retrieveKeywordContext } from '../services/keywordRagService.js';
import { AI_CONFIG } from '../utils/config.js';

// Fixed configurations, not selected using held-out outcomes. No vector scores are mocked here.
export function serializeEvaluationArtifact(report) {
  // Keep each query record on one line, avoiding tens of thousands of generated diff lines.
  const { results, ...header } = report;
  const configurations = results.map(({ rows, ...configuration }) =>
    JSON.stringify(configuration, null, 2).slice(0, -2) + ',\n  "rows": [\n    ' +
    rows.map(row => JSON.stringify(row)).join(',\n    ') + '\n  ]\n}');
  return JSON.stringify(header, null, 2).slice(0, -2) + ',\n  "results": [\n' +
    configurations.map(text => text.split('\n').map(line => '    ' + line).join('\n')).join(',\n') + '\n  ]\n}\n';
}
export async function runExperimentalEvaluation() {
  if (AI_CONFIG.MAX_RAG_RESULTS !== 3) throw new Error('Baseline evaluation requires the legacy default MAX_RAG_RESULTS=3.');
  const fixtures=JSON.parse(await readFile(new URL('../../test/fixtures/metadataRelevance.json',import.meta.url)));
  const partitions=JSON.parse(await readFile(new URL('../../test/fixtures/retrievalEvaluationPartitions.json',import.meta.url)));
  const assignments=validatePartitions(fixtures,partitions);
  const prepare=[],indexBuild=[],cold=[]; let snapshot;
  for(let i=0;i<5;i++) {
    const start=performance.now();const corpus=await loadMetadataCorpus();snapshot=buildRetrievalSnapshot(corpus);
    prepare.push(performance.now()-start);
    const indexStart=performance.now();buildLexicalIndex(snapshot.chunks);indexBuild.push(performance.now()-indexStart);
    const engine=await createExperimentalRetriever({snapshot});
    const coldStart=performance.now();await engine.retrieve(fixtures[0].query,{lanes:{vector:false},rerank:false,diversity:false});cold.push(performance.now()-coldStart);
  }
  const base=await createExperimentalRetriever({snapshot,config:{finalResults:5}});
  const noExact=await createExperimentalRetriever({snapshot,lexicalSearch:buildLexicalIndex(snapshot.chunks,{exactWeight:0}).search,config:{finalResults:5}});
  const noParent=await createExperimentalRetriever({snapshot,lexicalSearch:buildLexicalIndex(snapshot.chunks,{parentWeight:0}).search,config:{finalResults:5}});
  const lexicalOnly={lanes:{vector:false},rerank:false,diversity:false};
  const configurations=[
    {id:'A-legacy-keyword',description:'Unmodified legacy keyword retrieval; configured depth 3',depth:3,run:retrieveKeywordContext},
    {id:'B-experimental-lexical',description:'BM25 + local exact identifiers + bounded parent context',depth:5,run:q=>base.retrieve(q,lexicalOnly)},
    {id:'lexical-no-exact-feature',description:'Lexical ablation: exactWeight=0',depth:5,run:q=>noExact.retrieve(q,lexicalOnly)},
    {id:'lexical-no-parent-feature',description:'Lexical ablation: parentWeight=0',depth:5,run:q=>noParent.retrieve(q,lexicalOnly)},
    {id:'lexical-rerank-proxy',description:'Lexical-only reranking proxy; not semantic hybrid evaluation',depth:5,run:q=>base.retrieve(q,{lanes:{vector:false},diversity:false})},
    {id:'lexical-diversity-proxy',description:'Lexical-only reranking and diversity proxy',depth:5,run:q=>base.retrieve(q,{lanes:{vector:false}})},
    ...Object.keys(DEFAULT_RERANK_WEIGHTS).map(feature=>({id:`lexical-rerank-without-${feature}`,description:`Lexical-only reranking ablation: ${feature}=0; applicability inactive without filters`,depth:5,
      run:q=>base.retrieve(q,{lanes:{vector:false},diversity:false,rerankWeights:{...DEFAULT_RERANK_WEIGHTS,[feature]:0}})}))
  ];
  const results=[];
  for(const configuration of configurations){
    // One unmeasured warm-up. Preparation is outside all warm query timers.
    await configuration.run(fixtures[0].query);
    const rows=[],allTimes=[],allStages={},allLanes={};
    for(const fixture of fixtures){
      let response;const times=[],timings={},lanes={};
      for(let sample=0;sample<5;sample++){
        const start=performance.now();response=await configuration.run(fixture.query);const elapsed=performance.now()-start;times.push(elapsed);allTimes.push(elapsed);
        for(const [key,value]of Object.entries(response.telemetry?.timings||{})){(timings[key]||=[]).push(value);(allStages[key]||=[]).push(value);}
        for(const [key,value]of Object.entries(response.telemetry?.lanes||{})){(lanes[key]||=[]).push(value.latencyMs);if(value.status!=='disabled')(allLanes[key]||=[]).push(value.latencyMs);}
      }
      const candidateIds=Object.values(response.telemetry?.candidates||{}).slice(0,2).flat().map(c=>c.id);
      const candidates=candidateIds.length?[...new Set(candidateIds)].map(id=>snapshot.getChunk(id)):response.chunks;
      rows.push({id:fixture.id,query:fixture.query,split:assignments.get(fixture.id),relevantParentIds:fixture.relevantParentIds,
        sectionLabels:fixture.sectionLabels,requestedDepth:configuration.depth,
        ranking:response.chunks.map(c=>({id:c.id,parentRecordId:c.metadata.parentRecordId||c.metadata.id,sectionType:c.metadata.sectionType||null,score:c.score})),
        candidates:response.telemetry?{vector:response.telemetry.candidates.vector||[],lexical:response.telemetry.candidates.lexical||[]}:null,status:response.status,fallbackReason:response.fallbackReason,
        metrics:{...evaluateRanking(fixture,response.chunks,{requestedDepth:configuration.depth,candidates}),
          ...(configuration.id.startsWith('A-')?{sectionHitAt3:null,sectionReciprocalRank:null}:{})},
        commonDepth3Metrics:{...evaluateRanking(fixture,response.chunks.slice(0,3),{requestedDepth:3}),
          ...(configuration.id.startsWith('A-')?{sectionHitAt3:null,sectionReciprocalRank:null}:{})},
        latency:summarizeTimes(times),stageLatency:Object.fromEntries(Object.entries(timings).map(([k,v])=>[k,summarizeTimes(v)])),
        laneLatency:Object.fromEntries(Object.entries(lanes).map(([k,v])=>[k,summarizeTimes(v)]))});
    }
    results.push({configuration:{id:configuration.id,description:configuration.description,requestedDepth:configuration.depth,
      experimentalDefaults:configuration.id.startsWith('A-')?null:base.config},
      summary:Object.fromEntries(['development','heldOut','ambiguous','noRelevant'].map(split=>[split,summarizeEvaluation(rows.filter(r=>r.split===split))])),
      commonDepth3Summary:Object.fromEntries(['development','heldOut'].map(split=>[split,summarizeEvaluation(rows.filter(r=>r.split===split).map(r=>({metrics:r.commonDepth3Metrics})))])),
      performance:{warmRetrieval:summarizeTimes(allTimes),stages:Object.fromEntries(Object.entries(allStages).map(([k,v])=>[k,summarizeTimes(v)])),lanes:Object.fromEntries(Object.entries(allLanes).map(([k,v])=>[k,summarizeTimes(v)]))},rows});
  }
  const legacy=results[0],lexical=results[1];
  const regressions=lexical.rows.filter(row=>row.metrics.reciprocalRank<legacy.rows.find(r=>r.id===row.id).metrics.reciprocalRank)
    .map(row=>({id:row.id,query:row.query,legacy:legacy.rows.find(r=>r.id===row.id).ranking,experimental:row.ranking,
      investigation:row.id==='meta-04'
        ? 'Section-local coverage is 1/3 for competing Redis/cache children. Redis connection evidence BM25 5.31 exceeds stampede evidence 4.91; stampede is in parent title/keywords, whose contribution is deliberately bounded. Legacy parent-wide title/keyword scoring ranks redis-002 first. No weights were changed after observing held-out results.'
        : 'Inspect recorded section-local features against legacy parent-wide scoring; target labels do not establish other results as irrelevant.'}));
  return {schemaVersion:1,environment:{node:process.version,platform:platform(),release:release(),cpu:cpus()[0]?.model,logicalCpus:cpus().length,totalMemoryBytes:totalmem()},
    corpus:{identity:snapshot.corpusIdentity,chunks:snapshot.chunks.length,parents:new Set(snapshot.chunks.map(c=>c.metadata.parentRecordId)).size,options:snapshot.options,
      embeddingModel:'gemini-embedding-001',dimensions:768},
    methodology:{partitions,labelPolicy:partitions.labelPolicy,repetitions:5,ks:'First K chunks and first K unique parents reported separately; requested depth bounds available metrics.',
      limitations:'Single local process; caches and JIT affect timing. Target labels are incomplete. No tuning after held-out inspection. Ambiguous/no-relevant splits are not pooled with targeted hits. Legacy has no section labels. No semantic hybrid claims.',
      metricsUnavailable:['parent precision/recall, candidate recall: incomplete labels','nDCG: no exhaustive graded judgments','legacy section metrics: parent records lack section labels']},
    blockedConfigurations:['C-experimental-vector-only','D-experimental-hybrid-RRF','E-experimental-hybrid-reranking','F-experimental-hybrid-reranking-diversity'].map(id=>({id,status:'blocked',reason:'No explicitly authorized isolated pgvector service and real embedding preparation configured; structural tests use fixtures only.'})),
    performance:{corpusPreparationIncludingIndex:summarizeTimes(prepare),lexicalIndexConstruction:summarizeTimes(indexBuild),coldFirstQueryExcludingPreparation:summarizeTimes(cold),
      vectorQuery:null,indexLookup:summarizeTimes(Array.from({length:100},()=>{const t=performance.now();snapshot.getChunk(snapshot.chunks[0].id);return performance.now()-t;}))},results,regressions};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const result=await runExperimentalEvaluation();
  if(process.argv.includes('--write'))await writeFile(new URL('../../../docs/rag-2.0/phase-3c-evaluation.json',import.meta.url),serializeEvaluationArtifact(result));
  console.log(JSON.stringify({corpus:result.corpus,performance:result.performance,
    results:result.results.map(r=>({id:r.configuration.id,summary:r.summary})),regressions:result.regressions.map(r=>r.id)},null,2));
}
