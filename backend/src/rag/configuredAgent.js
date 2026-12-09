import {ragRuntime} from './ragRuntime.js';
export async function runConfiguredAgent(message,options={}, {runtime=ragRuntime,mode=process.env.BRAG_RETRIEVAL_MODE||'legacy',registry,generate,
  localEnabled=process.env.BRAG_LOCAL_ANSWERS_ENABLED==='true',localAuthorized=process.env.BRAG_LOCAL_RELEASE_AUTHORIZED==='true',
  escalationEnabled=process.env.BRAG_LOCAL_ESCALATION_ENABLED==='true',localEngine}={}){
  if(localEnabled){
    if(!localAuthorized)throw Object.assign(new Error('Local knowledge release is not authorized'),{status:503});
    const engine=localEngine||await(await import('./localAnswerEngine.js')).getConfiguredLocalEngine();
    const local=engine.answer(message,{history:options.conversationHistory||[],signal:options.signal});
    const decision=local.metadata.localAnswer.decision;
    if(decision==='local_answer_accepted'||!escalationEnabled||!['external_evidence_required','synthesis_required','current_information_required','insufficient_local_knowledge'].includes(decision))return local;
    return(await import('./localEscalation.js')).escalateLocalAnswer(message,local,engine,options,{registry,generate});
  }
  // No provider/MCP imports, discovery or vector publication are required above.
  const {runAgentOrchestrator}=await import('../services/agentOrchestrator.js');
  const lease=runtime.capture(mode);
  const result=await runtime.run(lease,async()=>{
    if(lease.mode==='v2'){
      const {createRagV2Integration}=await import('./ragV2Integration.js');
      const requestRegistry=registry||(await import('../services/mcpRegistry.js')).default.forkForRequest();
      const integration=createRagV2Integration(lease.bundle,{registry:requestRegistry,generate,signal:options.signal,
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
  return result;
}
