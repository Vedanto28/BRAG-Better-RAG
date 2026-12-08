import {sha256} from './retrievalSnapshot.js';
import {checkContextCitations} from './contextCitations.js';
export function measureContext(fixture,retrieval,assembly,snapshot) {
  const units=assembly.selectedContextUnits,targets=fixture.relevantParentIds||[fixture.parent];
  const sectionTargets=fixture.sectionLabels||(fixture.section?[{parentRecordId:fixture.parent,sectionType:fixture.section}]:[]);
  const parent=unit=>snapshot.getChunk(unit.id)?.metadata.parentRecordId;
  const section=unit=>snapshot.getChunk(unit.id)?.metadata.sectionType;
  const relevant=units.filter(u=>targets.includes(parent(u)));
  const presentParents=new Set(units.map(parent));
  const originalParents=new Set(retrieval.chunks.map(c=>c.metadata.parentRecordId));
  const expanded=units.filter(u=>u.origin==='expanded');
  const required=fixture.requiredText||[];
  const textUnits=units.filter(u=>parent(u)===fixture.parent&&(!fixture.section||section(u)===fixture.section));
  const hashes=units.map(u=>sha256(u.text));
  return {contextCharacters:assembly.renderedContext.length,estimatedTokens:assembly.tokenEstimate,
    retainedRelevantParentCoverage:targets.length?targets.filter(id=>presentParents.has(id)).length/targets.length:null,
    retainedLabelledSectionCoverage:sectionTargets.length?sectionTargets.filter(t=>units.some(u=>parent(u)===t.parentRecordId&&section(u)===t.sectionType)).length/sectionTargets.length:null,
    retrievedTargetsDropped:targets.filter(id=>originalParents.has(id)&&!presentParents.has(id)),
    requiredEvidenceCoverage:required.length?required.filter(t=>textUnits.some(u=>u.text.toLowerCase().includes(t.toLowerCase()))).length/required.length:null,
    noRelevantAcceptance:fixture.parentLabelStatus==='reviewed-no-relevant'?Number(units.length>0):null,
    duplicateContentRate:units.length?(units.length-new Set(hashes).size)/units.length:0,
    expandedUnits:expanded.length,labelledExpansionFraction:expanded.length?expanded.filter(u=>targets.includes(parent(u))&&(!sectionTargets.length||sectionTargets.some(t=>parent(u)===t.parentRecordId&&section(u)===t.sectionType))).length/expanded.length:null,
    sourceSpanCorrectness:units.length?units.filter(u=>u.text===u.spans.map(s=>snapshot.getChunk(u.id).chunk_text.slice(s.start,s.end)).join('\n')).length/units.length:null,
    citationMappingValidity:assembly.citationMap&&units.some(u=>u.label)?Number(units.every(u=>assembly.citationMap[u.label]?.chunkId===u.id)):null,
    unknownCitationRejected:assembly.citationMap?Number(!checkContextCitations('[R999999]',assembly.citationMap).valid):null,
    forbiddenSiblingCount:units.filter(u=>parent(u)===fixture.parent&&fixture.excludedSections?.includes(section(u))).length,
    relevantUnits:relevant.length};
}
export function summarizeContext(rows) {
  if(!rows.length)return {queries:0};
  const keys=Object.keys(rows[0].metrics).filter(k=>!Array.isArray(rows[0].metrics[k]));
  const result={queries:rows.length};
  for(const key of keys){const values=rows.map(r=>r.metrics[key]).filter(v=>typeof v==='number');result[key]=values.length?values.reduce((a,b)=>a+b,0)/values.length:null;}
  result.retrievedTargetDrops=rows.reduce((n,r)=>n+r.metrics.retrievedTargetsDropped.length,0);
  return result;
}
