import { assertCandidate, retrievalError } from './retrievalSnapshot.js';
import { queryFeatures, tokenizeTechnical } from './lexicalRetrieval.js';

export function deduplicateLane(snapshot, candidates) {
  if (!Array.isArray(candidates)) throw retrievalError('invalid_lane_result');
  const seen = new Set(), result = [];
  for (const candidate of candidates) {
    const chunk = assertCandidate(snapshot,candidate);
    if (seen.has(chunk.id)) continue;
    if (!Number.isFinite(candidate.score)) throw retrievalError('invalid_lane_score');
    seen.add(chunk.id); result.push({ ...chunk, score:candidate.score, ...(candidate.lexicalFeatures ? {lexicalFeatures:candidate.lexicalFeatures} : {}) });
  }
  return result;
}
export function fuseExperimental(snapshot, vector, lexical, { k = 60, vectorWeight = 1.2, lexicalWeight = 1 } = {}) {
  if (!(Number.isFinite(k) && k >= 1 && k <= 1000 && Number.isFinite(vectorWeight) && vectorWeight >= 0 && vectorWeight <= 5 && Number.isFinite(lexicalWeight) && lexicalWeight >= 0 && lexicalWeight <= 5 && vectorWeight+lexicalWeight > 0)) throw retrievalError('invalid_fusion_configuration');
  const fused = new Map();
  for (const [lane, candidates, weight] of [['vector',vector,vectorWeight],['lexical',lexical,lexicalWeight]]) {
    if (weight === 0) { deduplicateLane(snapshot, candidates); continue; }
    for (const [index,candidate] of deduplicateLane(snapshot,candidates).entries()) {
      if (!fused.has(candidate.id)) fused.set(candidate.id,{...snapshot.getChunk(candidate.id),fusedScore:0,laneRanks:{}});
      const item=fused.get(candidate.id); item.fusedScore+=weight/(k+index+1); item.laneRanks[lane]=index+1;
    }
  }
  return [...fused.values()].sort((a,b)=>b.fusedScore-a.fusedScore || (a.id<b.id?-1:a.id>b.id?1:0));
}
export const DEFAULT_RERANK_WEIGHTS = Object.freeze({ rrf:0.55, exactIdentifierMatch:0.20, localCoverage:0.15, titleCoverage:0.05, applicability:0.05 });
export function rerankExperimental(query, candidates, { enabled=true, weights=DEFAULT_RERANK_WEIGHTS, explicitFilters=false, unknownApplicabilityIds=[] } = {}) {
  if (Object.keys(weights).some(key=>!Object.hasOwn(DEFAULT_RERANK_WEIGHTS,key)) || Object.keys(DEFAULT_RERANK_WEIGHTS).some(key=>!Number.isFinite(weights[key])||weights[key]<0||weights[key]>1) || Object.values(weights).reduce((a,b)=>a+b,0)<=0) throw retrievalError('invalid_rerank_configuration');
  const sum=Object.values(weights).reduce((a,b)=>a+b,0);
  const unknown = new Set(unknownApplicabilityIds);
  return candidates.map((candidate,rank)=>{
    const features={rrf:1/(rank+1),...queryFeatures(query,candidate),applicability:explicitFilters&&!unknown.has(candidate.id)?1:0};
    const rankingScore=enabled ? Object.keys(weights).reduce((n,key)=>n+weights[key]*features[key],0)/sum : candidate.fusedScore;
    return {...candidate,rankingScore,rankingFeatures:features};
  }).sort((a,b)=>b.rankingScore-a.rankingScore || (a.id<b.id?-1:a.id>b.id?1:0));
}
export function selectExperimental(candidates, { limit=3, diversity=true, diversityPenalty=0.08, suppressNearDuplicates=true } = {}) {
  if (!Number.isInteger(limit)||limit<1||limit>20||!Number.isFinite(diversityPenalty)||diversityPenalty<0||diversityPenalty>1) throw retrievalError('invalid_selection_configuration');
  const unique=[],suppressed=[];
  for (const item of candidates) {
    const duplicate=unique.find(previous=>{
      if(previous.id===item.id||previous.metadata.contentHash===item.metadata.contentHash)return true;
      if(!suppressNearDuplicates||previous.metadata.parentRecordId!==item.metadata.parentRecordId||previous.metadata.sectionType!==item.metadata.sectionType)return false;
      const a=new Set(tokenizeTechnical(previous.metadata.searchable.section.text)), b=new Set(tokenizeTechnical(item.metadata.searchable.section.text));
      return a.size>=20&&b.size>=20&&[...a].filter(t=>b.has(t)).length/new Set([...a,...b]).size>=0.95;
    });
    if(duplicate)suppressed.push({id:item.id,duplicateOf:duplicate.id,reason:item.metadata.contentHash===duplicate.metadata.contentHash?'identical_content':'duplicate_or_same_section_near_duplicate'});
    else unique.push(item);
  }
  const remaining=[...unique],selected=[],parentCounts=new Map();
  const adjusted=item=>item.rankingScore-(diversity?diversityPenalty*(parentCounts.get(item.metadata.parentRecordId)||0)/(1+(parentCounts.get(item.metadata.parentRecordId)||0)):0);
  while(remaining.length&&selected.length<limit){
    remaining.sort((a,b)=>adjusted(b)-adjusted(a)||(a.id<b.id?-1:a.id>b.id?1:0));
    const item=remaining.shift();selected.push({...item,selectionScore:adjusted(item)});
    parentCounts.set(item.metadata.parentRecordId,(parentCounts.get(item.metadata.parentRecordId)||0)+1);
  }
  return {selected,suppressed};
}
