// Explicit local integration; no environment flag, route or production default selects it.
import {assertRetrievalSnapshot} from './retrievalSnapshot.js';
export async function runExperimentalAgent(message, { retriever, generate, signal, snapshot=retriever?.snapshot, contextOptions={}, history=[], operationTimeoutMs=20000 } = {}) {
  if (typeof retriever?.retrieve !== 'function' || typeof generate !== 'function') {
    throw new Error('An explicit experimental retriever and generator are required.');
  }
  if(!snapshot)throw new Error('An explicit authoritative snapshot is required for context assembly.');
  assertRetrievalSnapshot(snapshot);
  const { runAgentOrchestrator } = await import('../services/agentOrchestrator.js');
  const { assembleExperimentalContext, contextFallback, validateContextAnswer, contextDiagnostics } = await import('./contextAssembler.js');
  const { boundedCall } = await import('./experimentalEvidenceHarness.js');
  if(!Number.isInteger(operationTimeoutMs)||operationTimeoutMs<1||operationTimeoutMs>20000)throw new Error('invalid_experimental_deadline');
  return runAgentOrchestrator(message, {
    signal, conversationHistory: history,
    experimentalIntegration: { retrieve: q=>retriever.retrieve(q,{filters:contextOptions.filters||{},filterOptions:contextOptions.filterOptions||{},signal}),
      generate: args=>boundedCall(s=>generate({...args,signal:s}),signal,operationTimeoutMs),
      assemble: args=>assembleExperimentalContext({...contextOptions,...args,limits:{...contextOptions.limits,...args.limits},snapshot}),contextFallback,validateContextAnswer,contextDiagnostics }
  });
}
