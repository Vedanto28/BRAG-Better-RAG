import {ragRuntime} from './ragRuntime.js';
import {createRagV2Integration} from './ragV2Integration.js';
import {runAgentOrchestrator} from '../services/agentOrchestrator.js';
import mcpRegistry from '../services/mcpRegistry.js';
export async function runConfiguredAgent(message,options={}, {runtime=ragRuntime,mode=process.env.BRAG_RETRIEVAL_MODE||'legacy',registry,generate}={}){
  const lease=runtime.capture(mode);
  return runtime.run(lease,async()=>{
    if(lease.mode==='v2'){
      const integration=createRagV2Integration(lease.bundle,{registry:registry||mcpRegistry.forkForRequest(),generate,signal:options.signal,
        userCredentials:options.userCredentials,contextOptions:lease.bundle.contextOptions});
      return runAgentOrchestrator(message,{...options,conversationHistory:options.conversationHistory||[],experimentalIntegration:integration});
    }
    const result=await runAgentOrchestrator(message,options);
    if(lease.mode==='shadow'){
      const comparison=await lease.bundle.retriever.retrieve(message,{signal:options.signal});
      result.metadata.shadow={corpusIdentity:lease.bundle.snapshot.corpusIdentity,status:comparison.status,chunkIds:comparison.chunks.map(c=>c.id),extraGenerationCalls:0};
    }
    return result;
  });
}
