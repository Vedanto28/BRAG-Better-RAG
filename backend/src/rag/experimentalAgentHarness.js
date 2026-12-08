// Explicit local integration; no environment flag, route or production default selects it.
export async function runExperimentalAgent(message, { retriever, generate, signal } = {}) {
  if (typeof retriever?.retrieve !== 'function' || typeof generate !== 'function') {
    throw new Error('An explicit experimental retriever and generator are required.');
  }
  const { runAgentOrchestrator } = await import('../services/agentOrchestrator.js');
  return runAgentOrchestrator(message, {
    signal, conversationHistory: [],
    experimentalIntegration: { retrieve: retriever.retrieve, generate }
  });
}
