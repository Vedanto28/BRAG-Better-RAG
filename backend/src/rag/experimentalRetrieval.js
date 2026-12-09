import { performance } from 'node:perf_hooks';
import { createSnapshotLoader, retrievalError, assertRetrievalSnapshot, sha256 } from './retrievalSnapshot.js';
import { embeddingIdentity } from './experimentalEmbeddings.js';
import { filterExperimentalChunks } from './metadataFilters.js';
import { tokenizeTechnical } from './lexicalRetrieval.js';
import { deduplicateLane, fuseExperimental, rerankExperimental, selectExperimental } from './experimentalRanking.js';
import { isDiagnosticChunk } from '../services/retrievalContract.js';

export const EXPERIMENTAL_RETRIEVAL_DEFAULTS=Object.freeze({vectorCandidates:12,lexicalCandidates:12,rerankCandidates:24,finalResults:3,threshold:0.55,laneTimeoutMs:1000,queryTimeoutMs:2000});
const safeCodes=new Set(['query_timeout','query_cancelled','embedding_failure','embedding_unavailable','embedding_timeout','embedding_rate_limited','invalid_embedding','vector_store_failure','vector_generation_preparing','incomplete_vector_generation','mixed_vector_generation','invalid_candidate','corpus_mismatch']);
async function runLane(fn,{timeoutMs,signal}){
  const start=performance.now(),controller=new AbortController();let timer,abortListener;
  try{
    const stop=new Promise((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(retrievalError('query_timeout'));},timeoutMs);
      abortListener=()=>{controller.abort();reject(retrievalError('query_cancelled'));};
      if(signal?.aborted)abortListener();else signal?.addEventListener('abort',abortListener,{once:true});
    });
    const candidates=await Promise.race([stop,Promise.resolve().then(()=>{if(controller.signal.aborted)throw retrievalError('query_cancelled');return fn(controller.signal);})]);
    return {status:'success',candidates,latencyMs:performance.now()-start};
  }catch(error){return {status:'failed',reason:safeCodes.has(error.code)?error.code:'lane_failure',candidates:[],latencyMs:performance.now()-start};}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abortListener);}
}
const disabled=()=>({status:'disabled',candidates:[],latencyMs:0});
export async function createExperimentalRetriever({snapshot,vectorStore,lexicalSearch,config={},fusion={},loadSnapshot=createSnapshotLoader()}={}){
  snapshot ||= await loadSnapshot();
  assertRetrievalSnapshot(snapshot);
  const fusionSettings=Object.freeze({k:60,vectorWeight:1.2,lexicalWeight:1,...fusion});
  if(Object.keys(fusionSettings).some(k=>!['k','vectorWeight','lexicalWeight'].includes(k)))throw retrievalError('invalid_fusion_configuration');
  fuseExperimental(snapshot,[],[],fusionSettings);
  const settings=Object.freeze({...EXPERIMENTAL_RETRIEVAL_DEFAULTS,...config});
  if(Object.keys(settings).some(k=>!Object.hasOwn(EXPERIMENTAL_RETRIEVAL_DEFAULTS,k)))throw retrievalError('invalid_retrieval_configuration');
  for(const k of ['vectorCandidates','lexicalCandidates','rerankCandidates','finalResults','laneTimeoutMs','queryTimeoutMs'])if(!Number.isInteger(settings[k])||settings[k]<1||settings[k]>(k.endsWith('Ms')?10000:k==='finalResults'?20:200))throw retrievalError('invalid_retrieval_configuration');
  if(settings.vectorCandidates>100||settings.lexicalCandidates>100||settings.finalResults>settings.rerankCandidates||!Number.isFinite(settings.threshold)||settings.threshold< -1||settings.threshold>1)throw retrievalError('invalid_retrieval_configuration');
  return Object.freeze({corpusIdentity:snapshot.corpusIdentity,snapshot,config:settings,fusion: fusionSettings,
    async retrieve(query,{filters={},filterOptions={},lanes={vector:true,lexical:true},rerank=true,diversity=true,rerankWeights,signal}={}){
      const start=performance.now();
      const telemetry={corpusIdentity:snapshot.corpusIdentity,embeddingIdentity:embeddingIdentity(snapshot.corpusIdentity),config:settings,fusion:fusionSettings,lanes:{},candidates:{},timings:{}};
      const response=(chunks,method,status,reason=null)=>({chunks:chunks.map(c=>({...snapshot.getChunk(c.id),score:c.rankingScore??c.score??0,...(c.fusedScore===undefined?{}:{fusedScore:c.fusedScore})})),
        generalContext:chunks.filter(c=>!isDiagnosticChunk(c)).map(c=>c.chunk_text).join('\n\n'),debuggingContext:chunks.filter(isDiagnosticChunk).map(c=>c.chunk_text).join('\n\n'),retrievalMethod:method,
        vectorMatchesCount:telemetry.lanes.vector?.count||0,keywordMatchesCount:telemetry.lanes.lexical?.count||0,status,fallbackReason:reason,experimental:true,
        telemetry:{...telemetry,timings:{...telemetry.timings,totalMs:performance.now()-start}}});
      if(vectorStore && vectorStore.corpusIdentity!==snapshot.corpusIdentity)return response([],'none','degraded','corpus_mismatch');
      if(vectorStore && vectorStore.embeddingIdentity!==embeddingIdentity(snapshot.corpusIdentity))return response([],'none','degraded','embedding_identity_mismatch');
      if(signal?.aborted)return response([],'none','degraded','query_cancelled');
      if(typeof query!=='string'||query.length>4000)return response([],'none','degraded','invalid_query');
      if(!tokenizeTechnical(query).length)return response([],'none','empty','empty_query');
      const filterStart=performance.now();let eligibility;
      try{eligibility=filterExperimentalChunks(snapshot.chunks,filters,filterOptions);}catch{return response([],'none','degraded','invalid_filter');}
      telemetry.timings.filterMs=performance.now()-filterStart;telemetry.eligibility={eligible:eligibility.matches.length,unknown:eligibility.unknown.length,mismatches:eligibility.mismatches.length};
      telemetry.requestIdentity=sha256({query,filters,filterOptions});
      const eligibleIds=eligibility.matches.map(c=>c.id),eligible=new Set(eligibleIds);
      if(!eligibleIds.length)return response([],'none','empty','no_eligible_chunks');
      const activeLanes={vector:true,lexical:true,...lanes};
      if(Object.keys(activeLanes).some(k=>!['vector','lexical'].includes(k))||!Object.values(activeLanes).every(v=>typeof v==='boolean')||!Object.values(activeLanes).some(Boolean))return response([],'none','degraded','invalid_lane_configuration');
      const remainingMs=settings.queryTimeoutMs-(performance.now()-start);
      if(remainingMs<=0)return response([],'none','degraded','query_timeout');
      const run=async(name,enabled,fn,limit)=>{
        if(!enabled)return disabled();
        return runLane(async laneSignal=>{
          const candidates=deduplicateLane(snapshot,await fn(laneSignal));
          if(candidates.some(c=>!eligible.has(c.id)))throw retrievalError('corpus_mismatch');
          return candidates.slice(0,limit);
        },{timeoutMs:Math.min(settings.laneTimeoutMs,remainingMs),signal});
      };
      const [vector,lexical]=await Promise.all([
        run('vector',activeLanes.vector,async laneSignal=>{if(!vectorStore)throw retrievalError('embedding_unavailable');return vectorStore.search(query,{eligibleIds,limit:settings.vectorCandidates,threshold:settings.threshold,signal:laneSignal});},settings.vectorCandidates),
        run('lexical',activeLanes.lexical,laneSignal=>(lexicalSearch||snapshot.lexical.search)(query,{eligibleIds,limit:settings.lexicalCandidates,signal:laneSignal}),settings.lexicalCandidates)
      ]);
      for(const [name,lane]of [['vector',vector],['lexical',lexical]]){
        telemetry.lanes[name]={status:lane.status,reason:lane.reason||null,count:lane.candidates.length,latencyMs:lane.latencyMs};
        telemetry.candidates[name]=lane.candidates.map(c=>({id:c.id,score:c.score,corpusIdentity:snapshot.corpusIdentity,source:c.source,category:c.category,contentHash:c.metadata.contentHash,metadataHash:c.metadata.metadataHash,...(c.lexicalFeatures?{features:c.lexicalFeatures}:{})}));
      }
      const failures=[['vector',vector],['lexical',lexical]].filter(([,lane])=>lane.status==='failed');
      const fusionStart=performance.now();
      const fused=fuseExperimental(snapshot,vector.candidates,lexical.candidates,fusionSettings);
      telemetry.timings.fusionMs=performance.now()-fusionStart;telemetry.candidates.fused=fused.map(c=>({id:c.id,score:c.fusedScore,laneRanks:c.laneRanks}));
      const rerankStart=performance.now();
      const reranked=rerankExperimental(query,fused.slice(0,settings.rerankCandidates),{enabled:rerank,...(rerankWeights?{weights:rerankWeights}:{}),explicitFilters:Object.keys(filters).length>0,unknownApplicabilityIds:eligibility.unknown.map(c=>c.id)});
      telemetry.timings.rerankMs=performance.now()-rerankStart;telemetry.candidates.reranked=reranked.map(c=>({id:c.id,score:c.rankingScore,features:c.rankingFeatures}));
      const selectionStart=performance.now();
      const {selected,suppressed}=selectExperimental(reranked,{limit:settings.finalResults,diversity});telemetry.suppressed=suppressed;
      telemetry.timings.selectionMs=performance.now()-selectionStart;
      telemetry.selection=selected.map(c=>({id:c.id,rankingScore:c.rankingScore,selectionScore:c.selectionScore}));
      if(signal?.aborted)return response([],'none','degraded','query_cancelled');
      if(performance.now()-start>settings.queryTimeoutMs)return response([],'none','degraded','query_timeout');
      const method=vector.candidates.length?(lexical.candidates.length?'hybrid':'vector'):(lexical.candidates.length?'keyword':'none');
      return response(selected,method,failures.length?'degraded':selected.length?'success':'empty',failures.length?failures.map(([name,lane])=>`${name}:${lane.reason}`).join(';'):null);
    }
  });
}
