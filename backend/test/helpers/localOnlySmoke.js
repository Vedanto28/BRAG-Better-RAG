import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const calls={providerImports:0,fetch:0,runtimeCapture:0,generation:0,mcpDiscovery:0,mcpExecution:0};
registerHooks({resolve(specifier,context,next){
  if(/providers\/|agentOrchestrator|mcpRegistry|ragV2Integration|embeddingService|db\/connection|@google\/generative-ai/.test(specifier)){
    calls.providerImports++;throw new Error('LOCAL_ONLY: external pipeline import blocked');
  }
  return next(specifier,context);
}});
globalThis.fetch=()=>{calls.fetch++;throw new Error('LOCAL_ONLY: transport blocked');};
const {loadKnowledgeRelease}=await import('../../src/rag/knowledgeRelease.js');
const {createLocalAnswerEngine}=await import('../../src/rag/localAnswerEngine.js');
const {runConfiguredAgent}=await import('../../src/rag/configuredAgent.js');
const engine=createLocalAnswerEngine(await loadKnowledgeRelease());
const result=await runConfiguredAgent('What is RAG?',{}, {localEnabled:true,localAuthorized:true,localEngine:engine,mode:'v2',
  runtime:{capture(){calls.runtimeCapture++;throw new Error('Vector generation not published');}},
  generate(){calls.generation++;throw new Error('No generation');},registry:{getToolsForMode(){calls.mcpDiscovery++;throw new Error('No discovery');},callTool(){calls.mcpExecution++;throw new Error('No execution');}}});
assert.equal(result.metadata.localAnswer.decision,'local_answer_accepted');
assert.ok(Object.values(calls).every(n=>n===0));assert.equal(result.metadata.ragV2.embeddingIdentity,null);
console.log(JSON.stringify({accepted:true,calls,releaseIdentity:result.metadata.localAnswer.releaseIdentity}));
