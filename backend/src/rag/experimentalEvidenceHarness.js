import { assembleExperimentalContext, contextFallback, validateContextAnswer, EVIDENCE_TYPES } from './contextAssembler.js';
import { createCitationLedger } from './contextCitations.js';
import { sha256, assertRetrievalSnapshot } from './retrievalSnapshot.js';

export async function boundedCall(fn, signal, milliseconds) {
  const controller=new AbortController();let timer,listener;
  try {
    return await Promise.race([Promise.resolve().then(()=>{if(signal?.aborted)throw new Error('request_cancelled');return fn(controller.signal);}),
      new Promise((_,reject)=>{
        listener=()=>{controller.abort();reject(new Error('request_cancelled'));};
        if(signal?.aborted)listener();else signal?.addEventListener('abort',listener,{once:true});
        timer=setTimeout(()=>{controller.abort();reject(new Error('injected_operation_timeout'));},milliseconds);
      })]);
  } finally { clearTimeout(timer);signal?.removeEventListener('abort',listener); }
}

// An isolated investigation state machine, not an MCP registry or production activation path.
// Providers are explicitly supplied by the caller; no environment configuration is consulted.
export async function runExperimentalInvestigation(query, {retriever,snapshot=retriever?.snapshot,generate,
  evidenceProviders=[],history=[],contextOptions={},signal,maxSteps=3,operationTimeoutMs=1000}={}) {
  if(typeof retriever?.retrieve!=='function'||typeof generate!=='function'||!Array.isArray(evidenceProviders)||evidenceProviders.length>maxSteps-1||
    !Number.isInteger(maxSteps)||maxSteps<1||maxSteps>3||!Number.isInteger(operationTimeoutMs)||operationTimeoutMs<1||operationTimeoutMs>20000||
    evidenceProviders.some(p=>typeof p.id!=='string'||!p.id.trim()||!EVIDENCE_TYPES.includes(p.evidenceType)||typeof p.collect!=='function'))throw new Error('invalid_injected_investigation');
  assertRetrievalSnapshot(snapshot);
  if(signal?.aborted)throw new Error('request_cancelled');
  const retrieval=await boundedCall(s=>retriever.retrieve(query,{filters:contextOptions.filters||{},filterOptions:contextOptions.filterOptions||{},signal:s}),signal,operationTimeoutMs);
  const ledger=createCitationLedger(),externalEvidence=[],stages=[],failures=[];
  const systemInstructions='You are Mechamaru, an evidence-first read-only investigator. Investigate before proposing fixes. Do not infer repository facts from curated patterns. Separate agent inference from repository evidence, runtime observations, and documentation. No executable tools are exposed in this isolated harness.';
  for(let stage=0;stage<maxSteps;stage++){
    if(signal?.aborted)throw new Error('request_cancelled');
    if(stage>0){
      const provider=evidenceProviders[stage-1];if(!provider)break;
      try {
        const observation=await boundedCall(s=>provider.collect({query,signal:s,stage}),signal,operationTimeoutMs);
        if(typeof observation?.text!=='string'||typeof observation?.source!=='string')throw new Error('invalid_observation');
        // The trusted injected adapter owns classification, not response payload fields.
        externalEvidence.push({id:`${provider.id}:${sha256({text:observation.text,source:observation.source})}`,source:observation.source,
          title:provider.id,text:observation.text,evidenceType:provider.evidenceType});
      }catch{if(signal?.aborted)throw new Error('request_cancelled');failures.push({providerId:provider.id,reason:'injected_evidence_unavailable'});}
    }
    const assembly=assembleExperimentalContext({...contextOptions,query,retrieval,snapshot,history,systemInstructions,externalEvidence,ledger,signal});
    let text,provider='fixture',citationValidation=null;
    try{
      if(!assembly.budget.fits)throw new Error('input_budget_exceeded');
      const response=await boundedCall(s=>generate({systemPrompt:assembly.systemPrompt,messages:assembly.messages,tools:[],maxTokens:assembly.budget.reservedOutputTokens,signal:s}),signal,operationTimeoutMs);
      text=response?.text;provider=response?.provider||'injected';citationValidation=validateContextAnswer(text,assembly);
      if(!citationValidation.valid||typeof text!=='string'||!text.trim())throw new Error('invalid_injected_answer');
    }catch{if(signal?.aborted)throw new Error('request_cancelled');text=contextFallback(assembly);provider='fallback';}
    stages.push({stage,text,provider,assembly,citationValidation});
  }
  return {text:stages.at(-1)?.text||'',retrievalStatus:retrieval.status,stages,failures,externalEvidence,
    safety:{productionMcpUsed:false,productionPersistenceUsed:false},inferenceType:'agent_inference'};
}
