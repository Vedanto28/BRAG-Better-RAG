// Invoked only after server authorization; never part of accepted local answers.
import {createExperimentalRetriever} from './experimentalRetrieval.js';
import {createRagV2Integration} from './ragV2Integration.js';
import {runAgentOrchestrator} from '../services/agentOrchestrator.js';
import {assertKnowledgeRelease} from './knowledgeRelease.js';
import {planCapabilities} from '../services/capabilityPlanner.js';
const docs=['resolve-library-id','query-docs'];
export async function escalateLocalAnswer(message,local,engine,options,{registry,generate,repositoryIdentity=process.env.BRAG_REPOSITORY_ID}={}){
  const release=assertKnowledgeRelease(engine.release),decision=local.metadata.localAnswer.decision;
  if(decision==='external_evidence_required'&&!/^[-\w.]+\/[-\w.]+$/.test(repositoryIdentity||'')){
    local.metadata.localAnswer.reason='authorized_repository_identity_required';return local;
  }
  const synthesis=['synthesis_required','insufficient_local_knowledge'].includes(decision),documentation=decision==='current_information_required';
  let scopedRegistry=registry;
  if(!scopedRegistry&&!synthesis){
    const {default:shared,McpCapabilityRegistry}=await import('../services/mcpRegistry.js');
    // Scope before availability probes/discovery, not merely after exposing tools.
    const plan=planCapabilities(message);
    scopedRegistry=new McpCapabilityRegistry(shared.providers.filter(p=>documentation?p.category==='knowledge':p.category==='internal'||p.category==='repository'&&(plan.requiresRepository||plan.requiresGit)||p.category==='runtime'&&plan.requiresRuntime),{privacy:true});
  }
  scopedRegistry||={getToolsForMode:async()=>({tools:[]}),callTool:async()=>{throw new Error('Knowledge synthesis exposes no tools');}};
  const lexical=await createExperimentalRetriever({snapshot:release.snapshot});
  const retriever={corpusIdentity:release.corpusIdentity,retrieve:async(q,opts={})=>{
    const r=await lexical.retrieve(q,{...opts,lanes:{vector:false}});
    if(documentation)return {...r,chunks:[],generalContext:'',debuggingContext:'',retrievalMethod:'none',vectorMatchesCount:0,keywordMatchesCount:0,status:'empty',fallbackReason:'current_information_requires_live_documentation',telemetry:{...r.telemetry,embeddingIdentity:null,candidates:{},lanes:{}}};
    return {...r,telemetry:{...r.telemetry,embeddingIdentity:null}};
  }};
  const integration=createRagV2Integration({snapshot:release.snapshot,retriever,repositoryIdentity:repositoryIdentity||'local/knowledge',knowledgeReleaseIdentity:release.releaseIdentity},
    {registry:scopedRegistry,generate,signal:options.signal,userCredentials:options.userCredentials,toolAllowlist:synthesis?[]:documentation?docs:undefined});
  integration.allowTools=!synthesis;integration.knowledgeOnly=synthesis;integration.documentationOnly=documentation;integration.privacyMode=true;
  const result=await runAgentOrchestrator(message,{...options,conversationHistory:options.conversationHistory||[],experimentalIntegration:integration});
  result.metadata.localAnswer={...local.metadata.localAnswer,zeroExternalCalls:false,externalCalls:null,escalated:true};
  result.metadata.responseSource=result.metadata.toolsUsed?.length?'mcp_investigation':result.metadata.provider==='fallback'?'escalated_fallback':'llm_assisted';
  return result;
}
