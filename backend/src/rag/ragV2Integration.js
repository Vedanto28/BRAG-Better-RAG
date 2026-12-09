import {randomUUID} from 'node:crypto';
import {assembleExperimentalContext,contextFallback,contextDiagnostics,validateContextAnswer} from './contextAssembler.js';
import {createCitationLedger} from './contextCitations.js';
import {sha256} from './retrievalSnapshot.js';
import {resolveProviderBudget} from '../providers/providerBudget.js';
import {redactPersistedValue} from '../db/ragEvidencePersistence.js';
import {generateResponse} from '../providers/providerInterface.js';
import {queryIntent} from './contextSelector.js';
import {boundedCall} from './experimentalEvidenceHarness.js';
import {AI_CONFIG} from '../utils/config.js';
const readOnly=new Set('getCurrentDateTime calculator searchKnowledgeBase listRepositoryFiles readFile searchCode getRecentCommits inspectCommit parseErrorLog list_pull_requests get_pull_request list_issues get_issue search_issues list_commits get_pull_request_status get_file_contents list_pages new_page close_page navigate_page list_console_messages list_network_requests take_screenshot resolve-library-id query-docs'.split(' '));
export function createRagV2Integration(bundle,{registry,generate=generateResponse,signal,userCredentials={},requestId=randomUUID(),contextOptions={},toolAllowlist}={}){
  const ledger=createCitationLedger(),evidence=[],additionalRetrievals=[],failures=[];
  const allowed=name=>readOnly.has(name)&&(!toolAllowlist||toolAllowlist.includes(name));
  const expectedRepo=bundle.repositoryIdentity.toLowerCase();
  const scopedRegistry={
    async getToolsForMode(mode,query){const result=await boundedCall(()=>registry.getToolsForMode(mode,query),signal,20000);return {...result,tools:result.tools.filter(t=>allowed(t.name))};},
    getProviderForTool:name=>registry.getProviderForTool?.(name),resetAll:async()=>{},
    async callTool(call){
      if(!allowed(call.name))throw new Error('read_only_tool_required');
      if(call.name==='searchKnowledgeBase'){
        const query=call.arguments?.query;if(typeof query!=='string')throw new Error('invalid_rag_tool_query');
        const retrieval=await bundle.retriever.retrieve(query,{filters:contextOptions.filters||{},filterOptions:contextOptions.filterOptions||{},signal});
        if(additionalRetrievals.length>=2)throw new Error('additional_retrieval_limit');
        additionalRetrievals.push({query,retrieval});
        return {provider:{name:'rag-v2',category:'curated'},toolResult:{content:[{type:'text',text:'Matching RAG 2.0 knowledge is eligible for the next bounded context selection.'}]}};
      }
      return boundedCall(s=>registry.callTool({...call,signal:s}),signal,20000);
    }
  };
  return {
    allowTools:true,registry:scopedRegistry,intent:queryIntent,requestId,repositoryIdentity:bundle.repositoryIdentity,
    corpusIdentity:bundle.snapshot.corpusIdentity,embeddingIdentity:bundle.vectorStore?.embeddingIdentity||null,
    retrieve:q=>bundle.retriever.retrieve(q,{filters:contextOptions.filters||{},filterOptions:contextOptions.filterOptions||{},signal}),
    generate:args=>boundedCall(s=>generate({...args,signal:s}),signal,AI_CONFIG.REQUEST_TIMEOUT_MS),contextFallback,contextDiagnostics,validateContextAnswer,
    providerBudget:candidate=>resolveProviderBudget(candidate,{policies:bundle.budgetPolicies||{},counter:bundle.tokenCounter}),
    assemble:args=>assembleExperimentalContext({...contextOptions,...args,snapshot:bundle.snapshot,ledger,externalEvidence:evidence,additionalRetrievals,limits:{...contextOptions.limits,...args.limits}}),
    recordToolResult(name,args,result,provider){
      if(name==='searchKnowledgeBase')return;
      if(['calculator','getCurrentDateTime'].includes(name))return; // Utility output cannot establish repository facts.
      if(result?.isError||!Array.isArray(result?.content)||!result.content.every(c=>c.type==='text'&&typeof c.text==='string'))throw new Error('malformed_or_nontext_tool_evidence');
      const category=provider?.category;
      const type=name==='parseErrorLog'||category==='runtime'?'runtime_observation':category==='knowledge'?'external_documentation':
        category==='repository'||provider?.name==='internal'?'repository_evidence':provider?.evidenceType;
      if(!['repository_evidence','runtime_observation','external_documentation'].includes(type))throw new Error('evidence_classification_unverified');
      const declared=provider?.repositoryIdentity||(provider?._repoInfo?`${provider._repoInfo.owner}/${provider._repoInfo.repo}`:null);
      const argumentRepo=args?.owner&&args?.repo?`${args.owner}/${args.repo}`:null;
      let payloadRepo=null;
      try{const parsed=JSON.parse(result.content.map(c=>c.text).join('\n'));payloadRepo=parsed.repositoryIdentity||parsed.repository?.full_name||(typeof parsed.repository==='string'?parsed.repository:null);}catch{}
      if(type==='repository_evidence'&&payloadRepo&&payloadRepo.toLowerCase()!==expectedRepo)throw new Error('unrelated_repository_payload');
      if(type==='repository_evidence'&&((declared&&declared.toLowerCase()!==expectedRepo)||(argumentRepo&&argumentRepo.toLowerCase()!==expectedRepo)||(!declared&&provider?.name!=='internal')))throw new Error('unrelated_or_unverified_repository_evidence');
      const text=redactPersistedValue(result.content.map(c=>c.text).join('\n'),userCredentials);
      if(!text.trim()||text.length>100000)throw new Error('tool_evidence_size_invalid');
      const id=sha256({name,text,repo:expectedRepo});
      if(!evidence.some(e=>e.id===id))evidence.push({id,source:`${provider.name||'injected'}:${name}`,title:name,text,evidenceType:type,repositoryIdentity:declared||bundle.repositoryIdentity});
    },
    recordFailure(name){failures.push({toolName:name,reason:'tool_evidence_unavailable'});},
    diagnostics:()=>({requestId,corpusIdentity:bundle.snapshot.corpusIdentity,embeddingIdentity:bundle.vectorStore?.embeddingIdentity||null,repositoryIdentity:bundle.repositoryIdentity,
      ...(bundle.knowledgeReleaseIdentity?{knowledgeReleaseIdentity:bundle.knowledgeReleaseIdentity,responseMode:'local_lexical_escalation'}:{}),failures})
  };
}
