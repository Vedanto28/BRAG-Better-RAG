import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as moduleApi from 'node:module';

if (typeof moduleApi.registerHooks !== 'function') throw new Error('Offline isolation tests require node:module.registerHooks; the documented development runtime is Node 24.4.1.');
const backend = fileURLToPath(new URL('../', import.meta.url));
const guard = new URL('./offlineGuard.js', import.meta.url).href;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => ['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].includes(key.toUpperCase())));
env.NODE_ENV = 'test';
const jobs = [
  { name: 'knowledge release and zero-external-call answering', args: ['--test', 'test/testKnowledgeIntelligence.js', 'test/testPhase4QualityClosure.js', 'test/testLocalSemanticExperiment.js'] },
  { name: 'final integration, runtime, provider budgets, evidence boundaries and model configuration', args: ['--test', 'test/testFinalIntegration.js'] },
  { name: 'governance, contract, chunking and metadata', args: ['--test', 'test/testKnowledgeGovernance.js', 'test/testRagContextContract.js', 'test/testStructureAwareChunking.js', 'test/testChunkMetadata.js'] },
  { name: 'experimental retrieval isolation, lexical, hybrid, integration and evaluation', args: ['--test', 'test/testRetrievalCorpus.js', 'test/testLexicalRetrieval.js', 'test/testExperimentalHybrid.js', 'test/testExperimentalOrchestrator.js', 'test/testRetrievalEvaluation.js'] },
  { name: 'mocked provider/security regression', args: ['test/testProviderRouterAndSecurity.js'], mock: true },
  { name: 'mocked adaptive diagnostic regression (legacy banner incorrectly says real LLM)', args: ['test/testDiagnosticQualityAndAdaptiveLength.js'], mock: true },
  { name: 'context selection, compression, budgets, citations and injected evidence', args: ['--test', 'test/testContextSelection.js', 'test/testContextCompressionAndBudget.js', 'test/testContextAssembly.js', 'test/testContextIntegration.js', 'test/testContextEvaluation.js'] },
  { name: 'mocked reliability regression', args: ['test/testReliabilityAndPerformance.js'], mock: true }
];
let failures = 0;
for (const job of jobs) {
  console.log(`Offline suite: ${job.name}`);
  const result = spawnSync(process.execPath, ['--import', guard, ...job.args], { cwd: backend,
    env: { ...env, BRAG_OFFLINE_MOCK_SUITE: String(Boolean(job.mock)) }, stdio: 'inherit', timeout: 60000 });
  if (result.status !== 0) { failures++; console.error(`FAILED: ${job.name} (${result.error?.message || result.status})`); }
}
if (failures) process.exitCode = 1;
