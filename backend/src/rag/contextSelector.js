import { assertCandidate, assertRetrievalSnapshot, sha256 } from './retrievalSnapshot.js';
import { filterExperimentalChunks } from './metadataFilters.js';
import { queryFeatures, tokenizeTechnical } from './lexicalRetrieval.js';
import { embeddingIdentity } from './experimentalEmbeddings.js';

export const CONTEXT_GATE_DEFAULTS = Object.freeze({ minCoverage:0.34, minTerms:2 });
export function queryIntent(query) {
  const action=/\b(move|offload|select|choose|use|implement|configure|set|enable|disable|handle|manage|retry|release|reduce|optimi[sz]e|write|build|design|secure)\b/i;
  const implementation=(/\bhow\s+(?:do|can|should|would)\s+(?:i|we)\b|\bhow to\b|\b(?:should|can|may)\s+(?:i|we)\b/i.test(query)&&action.test(query))||
    /^(?:please\s+)?(?:move|offload|implement|configure|set|enable|disable|write|build|design)\b/i.test(query);
  const remediation=/\b(fix|fixes|repair|remediat\w*|resolve|solve|prevent|avoid)\b/i.test(query)||implementation;
  const sections=[];
  const kinds=[];
  if(/\bwhat (?:is|are)|\bdefine\b|\bexplain\b/i.test(query))kinds.push('conceptual');
  if(implementation)kinds.push('implementation');
  if(implementation&&/\b(configur\w*|settings?|parameters?|environment)\b/i.test(query))kinds.push('configuration');
  if(/\b(prevent|avoid)\b/i.test(query))kinds.push('prevention');
  if(/\b(compare|comparison|distinguish\w*|difference|versus|vs)\b/i.test(query)){kinds.push('comparison');sections.push('symptoms-causes','investigation-evidence');}
  if (/\b(symptom\w*|cause\w*|why|diagnos\w*|error\w*|failure\w*)\b/i.test(query)) sections.push('symptoms-causes');
  if (/\b(inspect|investigat\w*|evidence|measure|profil\w*|check|trace|diagnos\w*)\b/i.test(query)) sections.push('investigation-evidence');
  if(sections.includes('symptoms-causes'))kinds.push('diagnostic');
  if(sections.includes('investigation-evidence'))kinds.push('evidence');
  if (remediation) sections.push('fix-search');
  if(remediation&&!implementation)kinds.push('remediation');
  if(!kinds.length)kinds.push('ambiguous');
  return {remediation,actionable:remediation,diagnosisOnly:!remediation,kinds:[...new Set(kinds)],mixed:kinds.length>1,sections:[...new Set(sections)]};
}
export function selectContextCandidates({ query, retrieval, snapshot, filters={}, filterOptions={},
  gate=true, gateConfig={}, recoverTelemetry=true, expansion=false, maxExpansions=2, maxCandidates=12, diversity=true, signal } = {}) {
  assertRetrievalSnapshot(snapshot);
  if(signal?.aborted)throw new Error('context_cancelled');
  if(typeof query!=='string'||query.length>4000)throw new Error('invalid_context_query');
  if(![gate,recoverTelemetry,expansion,diversity].every(v=>typeof v==='boolean'))throw new Error('invalid_selection_configuration');
  const settings={...CONTEXT_GATE_DEFAULTS,...gateConfig};
  if(Object.keys(settings).some(k=>!Object.hasOwn(CONTEXT_GATE_DEFAULTS,k))||!Number.isFinite(settings.minCoverage)||settings.minCoverage<0||settings.minCoverage>1||!Number.isInteger(settings.minTerms)||settings.minTerms<1||settings.minTerms>20||!Number.isInteger(maxExpansions)||maxExpansions<0||maxExpansions>6||!Number.isInteger(maxCandidates)||maxCandidates<1||maxCandidates>40)throw new Error('invalid_selection_configuration');
  if(!retrieval?.experimental||!Array.isArray(retrieval.chunks)||!['success','empty','degraded'].includes(retrieval.status)||retrieval.telemetry?.corpusIdentity!==snapshot.corpusIdentity)throw new Error('invalid_retrieval_context_contract');
  const eligibility=filterExperimentalChunks(snapshot.chunks,filters,filterOptions),eligible=new Set(eligibility.matches.map(c=>c.id));
  const bound=retrieval.telemetry.requestIdentity===sha256({query,filters,filterOptions});
  // Empty/error responses can predate eligibility checks; no candidates may be recovered from them.
  if(!bound&&(retrieval.chunks.length||Object.values(retrieval.telemetry.candidates||{}).some(a=>a.length)))throw new Error('context_request_mismatch');
  const original=new Map(retrieval.chunks.map(c=>[c.id,assertCandidate(snapshot,c)]));
  const omitted=[],lanes=new Map();
  for(const name of ['vector','lexical']) {
    const candidates=retrieval.telemetry.candidates?.[name]||[];
    if(candidates.length && retrieval.telemetry.lanes?.[name]?.status!=='success')throw new Error('invalid_context_lane');
    for(const row of candidates) {
      const chunk=snapshot.getChunk(row.id);
      if(!chunk||row.corpusIdentity!==snapshot.corpusIdentity||row.source!==chunk.source||row.category!==chunk.category||row.contentHash!==chunk.metadata.contentHash||row.metadataHash!==chunk.metadata.metadataHash||!Number.isFinite(row.score))throw new Error('invalid_context_candidate');
      assertCandidate(snapshot,chunk);
      if(!eligible.has(chunk.id))throw new Error('context_filter_violation');
      if(name==='vector'&&(retrieval.telemetry.embeddingIdentity!==embeddingIdentity(snapshot.corpusIdentity)||row.score< -1||row.score>1))throw new Error('invalid_context_vector');
      if(!lanes.has(row.id))lanes.set(row.id,{});lanes.get(row.id)[name]=row;
    }
  }
  for(const chunk of original.values())if(!eligible.has(chunk.id))throw new Error('context_filter_violation');
  const rankRows=retrieval.telemetry.candidates?.reranked||retrieval.telemetry.candidates?.fused||[];
  const ranks=new Map(rankRows.map((r,i)=>[r.id,i]));
  const ids=[...new Set([...original.keys(),...(recoverTelemetry&&bound?lanes.keys():[])])];
  const terms=[...new Set(tokenizeTechnical(query))],intent=queryIntent(query);
  const tokenSets=new Map();
  const localTokens=chunk=>{if(!tokenSets.has(chunk.id))tokenSets.set(chunk.id,new Set(tokenizeTechnical(chunk.metadata.searchable.section.text)));return tokenSets.get(chunk.id);};
  function describe(chunk,origin,rank) {
    const features=queryFeatures(query,chunk),local=localTokens(chunk);
    const covered=terms.filter(t=>local.has(t)).length;
    // Phase 3C's all-caps identifier detector misses named Error/Exception classes.
    // This Boolean gate uses exact whole-token occurrence, not a new ranking score.
    const exactErrorIdentifier=terms.length===1&&/^[a-z][a-z0-9_]*(?:error|exception)$/i.test(query.trim())&&local.has(query.trim().toLowerCase());
    const vector=lanes.get(chunk.id)?.vector;
    const semantic=Boolean(vector&&vector.score>=(retrieval.telemetry.config?.threshold??0.55));
    const title=new Set(tokenizeTechnical(chunk.metadata.searchable.parent.title));
    const titleCovered=terms.filter(t=>title.has(t)).length;
    const parentConcept=titleCovered>=2&&covered>=1&&Boolean(lanes.get(chunk.id)?.lexical?.features?.bm25>0);
    const uncertainTopic=terms.length===1&&features.titleCoverage===1&&covered===1&&intent.kinds.includes('ambiguous');
    const useful=semantic||exactErrorIdentifier||parentConcept||features.exactIdentifierMatch>0||(covered>=settings.minTerms&&features.localCoverage>=settings.minCoverage)||(terms.length===1&&features.titleCoverage===1&&covered===1);
    return {chunk,origin,rank,features:{...features,coveredTerms:covered,titleCoveredTerms:titleCovered,parentConcept,uncertainTopic,exactErrorIdentifier,vectorSimilarity:vector?.score??null},
      gate:!gate?'disabled':semantic?'semantic_match':uncertainTopic?'uncertain_topic':parentConcept?'parent_concept_match':useful?'lexical_match':covered?'weak_match':'no_match',
      accepted:!gate||useful,reason:origin==='expanded'?'complementary_section_requested':undefined};
  }
  let candidates=ids.map((id,i)=>describe(snapshot.getChunk(id),original.has(id)?'retrieved':'telemetry',ranks.get(id)??(rankRows.length+i)));
  candidates=candidates.filter(item=>{
    if(!intent.remediation&&item.chunk.metadata.sectionType==='fix-search'){omitted.push({id:item.chunk.id,reason:'remediation_not_requested'});return false;}
    if(!item.accepted){omitted.push({id:item.chunk.id,reason:item.gate});return false;}return true;
  }).sort((a,b)=>a.rank-b.rank||a.chunk.id.localeCompare(b.chunk.id,'en'));
  const selected=[],hashes=new Set();
  // Bounded redundancy penalty uses section-local token Jaccard, not parent identity alone.
  while(candidates.length&&selected.length<maxCandidates){
    const redundancy=item=>Math.max(0,...selected.map(previous=>{
      const a=localTokens(item.chunk),b=localTokens(previous.chunk);
      return [...a].filter(t=>b.has(t)).length/Math.max(1,new Set([...a,...b]).size);
    }));
    candidates.sort((a,b)=>(1/(b.rank+1)-(diversity?0.15*redundancy(b):0))-(1/(a.rank+1)-(diversity?0.15*redundancy(a):0))||a.rank-b.rank);
    const item=candidates.shift();
    if(hashes.has(item.chunk.metadata.contentHash)){omitted.push({id:item.chunk.id,reason:'duplicate_content'});continue;}
    selected.push(item);hashes.add(item.chunk.metadata.contentHash);
  }
  omitted.push(...candidates.map(c=>({id:c.chunk.id,reason:'candidate_limit'})));
  if(expansion){
    const seen=new Set(selected.map(c=>c.chunk.id));let expanded=0;
    // Only original selected seeds; no recursive traversal or parent metadata reconstruction.
    for(const seed of [...selected])for(const sibling of snapshot.index.getSiblings(seed.chunk.id)){
      if(expanded>=maxExpansions||seen.has(sibling.id)||!eligible.has(sibling.id)||!intent.sections.includes(sibling.metadata.sectionType)||sibling.metadata.sectionType===seed.chunk.metadata.sectionType)continue;
      const chunk=assertCandidate(snapshot,sibling),item=describe(chunk,'expanded',seed.rank+0.5);
      // Parent identity plus explicitly requested complementary section is the expansion signal;
      // a semantic seed may justify complementary text without lexical word overlap.
      selected.push({...item,accepted:true,expansionSeedId:seed.chunk.id});seen.add(chunk.id);expanded++;
    }
  }
  const unavailable=retrieval.status==='degraded'&&!selected.length;
  return {candidates:selected,omitted,intent,gateConfig:settings,
    relevanceStatus:unavailable?'retrieval_unavailable':retrieval.status==='degraded'&&selected.length?'partial_retrieval':selected.length?(selected.every(c=>c.features.uncertainTopic)?'uncertain_matches':'useful_knowledge'):omitted.some(o=>o.reason==='weak_match')?'uncertain_matches':'no_relevant_knowledge'};
}
