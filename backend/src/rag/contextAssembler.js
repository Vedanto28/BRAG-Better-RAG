import { performance } from 'node:perf_hooks';
import { selectContextCandidates } from './contextSelector.js';
import { compressContextText } from './contextCompressor.js';
import { createTokenBudget } from './tokenBudget.js';
import { createCitationLedger, checkContextCitations, quoteContextData } from './contextCitations.js';
import { deepFreeze, sha256 } from './retrievalSnapshot.js';

export const EVIDENCE_TYPES = Object.freeze(['repository_evidence','runtime_observation','external_documentation']);
const labels = Object.freeze({curated_general:'General knowledge (curated reference, not observed evidence)',
  curated_diagnostic:'Diagnostic hypotheses (curated reference, not confirmed for this repository)',
  repository_evidence:'Repository evidence',runtime_observation:'Runtime observation',external_documentation:'External documentation evidence'});
export const renderContextUnit = unit => `${unit.label?unit.label+' ':''}${labels[unit.evidenceType]}\n${quoteContextData({source:unit.source,title:unit.title,text:unit.text})}`;
const render = units => units.map(renderContextUnit).join('\n\n');

export function assembleExperimentalContext({ query, retrieval, snapshot, filters={}, filterOptions={}, signal,
  systemInstructions='', history=[], messages, tools=[], counter, limits={}, ledger=createCitationLedger(), externalEvidence=[],
  selection={}, compression=true, citations=true, additionalRetrievals=[] } = {}) {
  const started=performance.now();
  if(typeof compression!=='boolean'||typeof citations!=='boolean')throw new Error('invalid_context_configuration');
  if(signal?.aborted)throw new Error('context_cancelled');
  const selected=selectContextCandidates({...selection,query,retrieval,snapshot,filters,filterOptions,signal});
  if(!Array.isArray(additionalRetrievals)||additionalRetrievals.length>2)throw new Error('additional_retrieval_limit');
  const known=new Set(selected.candidates.map(c=>c.chunk.id));
  for(const extra of additionalRetrievals){
    const supplemental=selectContextCandidates({...selection,query:extra.query,retrieval:extra.retrieval,snapshot,filters,filterOptions,signal});
    for(const item of supplemental.candidates)if(!known.has(item.chunk.id)&&(selected.intent.remediation||item.chunk.metadata.sectionType!=='fix-search')){
      selected.candidates.push({...item,origin:'tool_retrieval'});known.add(item.chunk.id);
      selected.relevanceStatus=retrieval.status==='degraded'||extra.retrieval.status==='degraded'?'partial_retrieval':'useful_knowledge';
    }
  }
  const budget=createTokenBudget({systemInstructions:systemInstructions+`\n\nCurated retrieval state: ${selected.relevanceStatus}.`,query,history,messages,tools,counter,limits});
  const knowledge=[],evidence=[],omitted=[...selected.omitted],citationMap={},seenEvidence=new Set(),selectedText=new Set();
  let knowledgeRendered='',evidenceRendered='';
  const append=(previous,next)=>previous?previous+'\n\n'+next:next;
  const include = (item, external=false) => {
    if(signal?.aborted)throw new Error('context_cancelled');
    const chunk=item.chunk,original=external?item.text:chunk.chunk_text;
    const key=external?`evidence:${item.id}:${sha256({text:item.text,evidenceType:item.evidenceType,source:item.source})}`:`knowledge:${snapshot.corpusIdentity}:${chunk.id}`;
    const label=citations?ledger.peek(key):null;
    const base=external?{id:item.id,source:item.source,title:item.title||item.source,evidenceType:item.evidenceType,origin:'external'}:
      {id:chunk.id,source:chunk.source,title:chunk.metadata.title,evidenceType:chunk.metadata.recordType==='diagnostic'?'curated_diagnostic':'curated_general',
        origin:item.origin,features:item.features,gate:item.gate,expansionSeedId:item.expansionSeedId||null};
    const fits = text => {
      if(!text)return false;
      const proposed={...base,label,text};
      const rendered=renderContextUnit(proposed);
      return budget.assess(external?knowledgeRendered:append(knowledgeRendered,rendered),external?append(evidenceRendered,rendered):evidenceRendered).fits;
    };
    // Tool evidence is an indivisible attributed observation. Never compress away its qualifiers.
    const compressed=external?(fits(original)?{text:original,spans:[{start:0,end:original.length}],compressed:false}:{text:'',reason:'external_unit_over_budget'}):
      compressContextText(original,{query,fits,enabled:compression,diagnosisOnly:!selected.intent.remediation&&chunk.metadata.recordType==='diagnostic'});
    if(!compressed.text){omitted.push({id:base.id,reason:compressed.reason||'budget_or_policy'});return;}
    const textIdentity=sha256({text:compressed.text,type:base.evidenceType,...(external?{source:base.source}:{})});
    if(selectedText.has(textIdentity)){omitted.push({id:base.id,reason:'duplicate_selected_text'});return;}selectedText.add(textIdentity);
    const unit={...base,label:citations?ledger.include(key):null,text:compressed.text,spans:compressed.spans,compressed:compressed.compressed};
    (external?evidence:knowledge).push(unit);
    if(external)evidenceRendered=append(evidenceRendered,renderContextUnit(unit));else knowledgeRendered=append(knowledgeRendered,renderContextUnit(unit));
    const provenance=external?{evidenceId:item.id,evidenceType:item.evidenceType,source:item.source,contentHash:sha256(original),retainedSourceSpans:unit.spans,origin:'external'}:
      {chunkId:chunk.id,parentRecordId:chunk.metadata.parentRecordId,corpusIdentity:snapshot.corpusIdentity,sectionType:chunk.metadata.sectionType,
        sourceFile:chunk.source,sourceReferences:structuredClone(chunk.metadata.sourceReferences),contentHash:chunk.metadata.contentHash,metadataHash:chunk.metadata.metadataHash,
        retainedSourceSpans:unit.spans,origin:item.origin,expansionSeedId:item.expansionSeedId||null};
    unit.provenance=provenance;
    if(citations)citationMap[unit.label]=provenance;
  };
  // Evidence has its own cap and is reserved first, so selected knowledge cannot silently crowd
  // observed facts out of the full-input budget. Knowledge retains relevance order internally.
  if(!Array.isArray(externalEvidence)||externalEvidence.length>12)throw new Error('invalid_external_evidence');
  for(const item of externalEvidence){
    if(!item||typeof item.id!=='string'||!item.id||typeof item.source!=='string'||!item.source||typeof item.text!=='string'||!item.text.trim()||item.text.length>100000||!EVIDENCE_TYPES.includes(item.evidenceType))throw new Error('invalid_external_evidence');
    const identity=sha256({text:item.text,evidenceType:item.evidenceType,source:item.source});
    if(seenEvidence.has(identity)){omitted.push({id:item.id,reason:'duplicate_external_evidence'});continue;}seenEvidence.add(identity);include(item,true);
  }
  const seeds=selected.candidates.filter(c=>c.origin!=='expanded');
  for(const seed of seeds){include(seed);for(const expanded of selected.candidates.filter(c=>c.expansionSeedId===seed.chunk.id))include(expanded);}
  const renderedKnowledge=knowledgeRendered,renderedEvidence=evidenceRendered,renderedContext=[renderedKnowledge,renderedEvidence].filter(Boolean).join('\n\n');
  const accounting=budget.assess(renderedKnowledge,renderedEvidence);
  const units=[...knowledge,...evidence];
  const contextStatus=!accounting.fits?'input_budget_exceeded':units.length?'accepted':selected.candidates.length||externalEvidence.length?'budget_exhausted':selected.relevanceStatus;
  return deepFreeze({selectedContextUnits:units,renderedContext,generalContext:render(knowledge.filter(u=>u.evidenceType==='curated_general')),
    debuggingContext:render(knowledge.filter(u=>u.evidenceType==='curated_diagnostic')),externalEvidenceContext:renderedEvidence,citationMap,
    tokenEstimate:accounting.knowledgeTokens+accounting.evidenceTokens,countingMethod:accounting.method,characterCount:renderedContext.length,budget:accounting,
    expandedUnitCount:units.filter(u=>u.origin==='expanded').length,compressedUnitCount:units.filter(u=>u.compressed).length,omittedUnits:omitted,
    corpusIdentity:snapshot.corpusIdentity,retrievalStatus:retrieval.status,retrievalFallbackReason:retrieval.fallbackReason,contextStatus,relevanceStatus:selected.relevanceStatus,
    contextFound:units.length>0,knowledgeContextFound:knowledge.length>0,selectionDecisions:selected.candidates.map(c=>({id:c.chunk.id,rank:c.rank,origin:c.origin,gate:c.gate,features:c.features})),
    systemPrompt:budget.systemPrompt(renderedContext),promptHash:sha256(budget.systemPrompt(renderedContext)),messages:budget.messages,previousCitationLabels:ledger.labels(),latencyMs:performance.now()-started});
}

export function contextDiagnostics(assembly) {
  const {systemPrompt,messages,...diagnostics}=assembly;
  return diagnostics; // Do not echo private conversation history or internal instructions in response metadata.
}

export function contextFallback(assembly) {
  if(assembly.contextStatus==='input_budget_exceeded')return 'The model input budget is exhausted before evidence can be included. Shorten the query or history before drawing a diagnosis.';
  if(assembly.contextStatus==='budget_exhausted')return 'Retrieved candidates were not included because complete eligible evidence units could not fit the context budget. This does not establish that relevant knowledge is absent.';
  return assembly.contextFound
    ? `Curated guidance and explicitly attributed evidence follow; curated guidance is not observed repository evidence.\n\n${assembly.renderedContext}`
    : assembly.relevanceStatus==='retrieval_unavailable'
      ? 'Curated retrieval is unavailable; this does not establish that relevant knowledge is absent. Collect targeted evidence before diagnosing.'
      : 'Insufficient accepted curated knowledge for a supported diagnosis. Collect targeted evidence before drawing a conclusion.';
}
export function validateContextAnswer(text, assembly) {
  return checkContextCitations(text,assembly.citationMap,assembly.previousCitationLabels);
}
