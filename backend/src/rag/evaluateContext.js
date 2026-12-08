import {readFile,writeFile} from 'node:fs/promises';
import {cpus,platform} from 'node:os';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {createSnapshotLoader} from './retrievalSnapshot.js';
import {createExperimentalRetriever} from './experimentalRetrieval.js';
import {assembleRetrievedContext,isDiagnosticChunk} from '../services/retrievalContract.js';
import {buildMechamaruSystemInstruction} from '../services/agentOrchestrator.js';
import {assembleExperimentalContext} from './contextAssembler.js';
import {selectContextCandidates,CONTEXT_GATE_DEFAULTS} from './contextSelector.js';
import {BYTE_TOKEN_COUNTER} from './tokenBudget.js';
import {summarizeTimes} from './retrievalEvaluation.js';
import {measureContext,summarizeContext} from './contextEvaluation.js';
import {runExperimentalAgent} from './experimentalAgentHarness.js';

function legacyAssembly(retrieval){
  const renderedContext=assembleRetrievedContext(retrieval),units=[];let cursor=0;
  for(const [diagnostic,label]of [[false,'General knowledge (curated reference, not observed evidence):\n'],[true,'Diagnostic hypotheses (curated reference, not confirmed for this repository):\n']]){
    const chunks=retrieval.chunks.filter(c=>isDiagnosticChunk(c)===diagnostic);if(!chunks.length)continue;
    if(cursor)cursor+=2;cursor+=label.length;
    for(const [i,chunk]of chunks.entries()){
      if(i)cursor+=2;
      const length=Math.min(chunk.chunk_text.length,Math.max(0,renderedContext.length-cursor));
      if(length)units.push({id:chunk.id,text:chunk.chunk_text.slice(0,length),spans:[{start:0,end:length}],origin:'retrieved',label:null});
      cursor+=chunk.chunk_text.length;
    }
  }
  return {renderedContext,selectedContextUnits:units,tokenEstimate:BYTE_TOKEN_COUNTER.count(renderedContext),citationMap:null,contextStatus:units.length?'accepted':'empty',expandedUnitCount:0,compressedUnitCount:0};
}
export async function evaluateContextIntelligence(){
  const snapshot=await createSnapshotLoader()();
  const original=JSON.parse(await readFile(new URL('../../test/fixtures/metadataRelevance.json',import.meta.url)));
  const partitions=JSON.parse(await readFile(new URL('../../test/fixtures/retrievalEvaluationPartitions.json',import.meta.url)));
  const contextFixtures=JSON.parse(await readFile(new URL('../../test/fixtures/contextRelevance.json',import.meta.url)));
  const originalSplit=id=>Object.entries(partitions).find(([key,value])=>['development','heldOut','ambiguous','noRelevant'].includes(key)&&value.includes(id))?.[0];
  const fixtures=[...original.map(f=>({...f,split:`previously-observed-${originalSplit(f.id)}`})),...contextFixtures.fixtures];
  const engine=await createExperimentalRetriever({snapshot});
  const responses=new Map();for(const f of fixtures)responses.set(f.id,await engine.retrieve(f.query,{lanes:{vector:false}}));
  // Provisional parameters are evaluated only on the original DEVELOPMENT partition.
  // The fixed .34 default predates these runs; there is no post-hoc held-out selection.
  const developmentGateComparison=[.25,.34,.5].map(minCoverage=>{
    const rows=original.filter(f=>partitions.development.includes(f.id)).map(f=>{
      const selection=selectContextCandidates({query:f.query,retrieval:responses.get(f.id),snapshot,gateConfig:{minCoverage}});
      return {id:f.id,accepted:selection.candidates.map(c=>c.chunk.id),targetParentsFound:f.relevantParentIds.filter(id=>selection.candidates.some(c=>c.chunk.metadata.parentRecordId===id)).length};
    });return {minCoverage,minTerms:2,rows};
  });
  const systemInstructions=buildMechamaruSystemInstruction({level:'medium',toolsActive:false,fixAllowed:false});
  const configs=[
    {id:'A-phase3c',legacy:true},
    {id:'B-gated',selection:{expansion:false},compression:false,citations:false},
    {id:'C-expanded',selection:{expansion:true},compression:false,citations:false},
    {id:'D-compressed',selection:{expansion:true},compression:true,citations:false},
    {id:'E-complete',selection:{expansion:true},compression:true,citations:true},
    {id:'E-without-diversity',selection:{expansion:true,diversity:false},compression:true,citations:true},
    {id:'E-without-gate',selection:{gate:false,expansion:true},compression:true,citations:true}
  ];
  const results=[];
  for(const config of configs){
    const rows=[],allTimes=[];
    for(const fixture of fixtures){
      const retrieval=responses.get(fixture.id);let assembly;const elapsed=[];
      for(let i=0;i<3;i++){
        const t=performance.now();assembly=config.legacy?legacyAssembly(retrieval):assembleExperimentalContext({query:fixture.query,retrieval,snapshot,systemInstructions,
          selection:config.selection,compression:config.compression,citations:config.citations});
        const duration=performance.now()-t;elapsed.push(duration);allTimes.push(duration);
      }
      rows.push({id:fixture.id,query:fixture.query,split:fixture.split,contextStatus:assembly.contextStatus,retrievalStatus:retrieval.status,
        metrics:measureContext(fixture,retrieval,assembly,snapshot),latency:summarizeTimes(elapsed),
        selected:assembly.selectedContextUnits.map(u=>({id:u.id,label:u.label,origin:u.origin,text:u.text,spans:u.spans})),
        omitted:assembly.omittedUnits||[],citations:assembly.citationMap,budget:assembly.budget||null});
    }
    results.push({configuration:config,latency:summarizeTimes(allTimes),summary:Object.fromEntries([...new Set(fixtures.map(f=>f.split))].map(split=>[split,summarizeContext(rows.filter(r=>r.split===split))])),rows});
  }
  const endToEnd=[];
  for(const query of ['What are embeddings?','Why PostgreSQL pool timeout?','Who won the football match?']){
    const samples=[];let result;
    const retriever={snapshot,retrieve:(q,opts)=>engine.retrieve(q,{...opts,lanes:{vector:false}})};
    for(let i=0;i<3;i++){
      const t=performance.now();result=await runExperimentalAgent(query,{retriever,generate:async()=>({text:'Injected generation fixture; no semantic answer assessment.',provider:'fixture'})});samples.push(performance.now()-t);
    }
    endToEnd.push({query,latency:summarizeTimes(samples),contextStatus:result.metadata.contextAssembly.contextStatus,liveGeneration:false});
  }
  return {version:'phase3d-offline-v1',corpusIdentity:snapshot.corpusIdentity,environment:{node:process.version,platform:platform(),cpu:cpus()[0]?.model,logicalCpus:cpus().length},
    methodology:{annotationPolicy:contextFixtures.annotationPolicy,originalPartitionsPreserved:true,gateDefaults:CONTEXT_GATE_DEFAULTS,
      limitations:'All retrieval is real local lexical retrieval. No semantic vectors or live generation. Previously inspected held-out queries are regression inputs, not pristine tuning evidence. New prospective labels require independent review. Coverage measures known targets, not exhaustive recall. All B-E variants enforce the same safety budget; E adds prompt citation labels. A retains the actual 5000-character legacy cut.',
      repetitions:3,fixtureCount:fixtures.length,counter:BYTE_TOKEN_COUNTER.name,exactTokenCounts:false,calibratedProbabilities:false},
    developmentGateComparison,results,endToEnd,
    blocked:['real pgvector: Docker Linux engine unavailable','real embedding and semantic answer-quality assessment','production MCP/persistence integration and activation']};
}
function serialize(report){const {results,...header}=report;return JSON.stringify(header,null,2).slice(0,-2)+',\n  "results": [\n'+results.map(({rows,...rest})=>JSON.stringify(rest,null,2).slice(0,-2)+',\n"rows":[\n'+rows.map(r=>JSON.stringify(r)).join(',\n')+'\n]}').join(',\n')+'\n]}\n';}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const report=await evaluateContextIntelligence();
  if(process.argv.includes('--write'))await writeFile(new URL('../../../docs/rag-2.0/phase-3d-context-evaluation.json',import.meta.url),serialize(report));
  console.log(JSON.stringify({results:report.results.map(r=>({configuration:r.configuration,summary:r.summary,latency:r.latency})),endToEnd:report.endToEnd},null,2));
}
