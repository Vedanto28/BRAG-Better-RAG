import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { cpus, platform } from 'node:os';
import { performance } from 'node:perf_hooks';
import { loadKnowledgeRelease, normalizeQuestion } from '../src/rag/knowledgeRelease.js';
import { createLocalAnswerEngine } from '../src/rag/localAnswerEngine.js';
import { sha256 } from '../src/rag/retrievalSnapshot.js';
import { answerSourceText } from '../src/rag/answerSource.js';
import { loadEncoder, buildSemanticIndex, fuseRanks, modelSpec } from './localSemanticIndex.mjs';
import { decideWithReviewedFacets } from './semanticSufficiency.mjs';

const [modelDirectory, outputDirectory] = process.argv.slice(2);
if (!modelDirectory || !outputDirectory) throw new Error('Pass prepared model directory and output directory');
let externalAttempts = 0;
globalThis.fetch = () => { externalAttempts++; throw new Error('External transport blocked'); };
const start = performance.now();
const cpuStart = process.cpuUsage();
const memory = { initial: process.memoryUsage() };
const release = await loadKnowledgeRelease();
const releaseMs = performance.now() - start;
const experimentDocs = new URL('../../docs/rag-2.0/', import.meta.url);
const regression = JSON.parse(await readFile(new URL('phase-4-quality-benchmark-results.json', experimentDocs)));
const lockedBytes = await readFile(new URL('../test/fixtures/phase4SemanticLocked.json', import.meta.url));
const locked = JSON.parse(lockedBytes.toString('utf8').replace(/^\uFEFF/, ''));
const faq = new Set(release.answers.flatMap(answer => [answer.question, ...answer.variations]).map(normalizeQuestion));
const answers = new Map(release.answers.map(answer => [answer.id, answer]));
const fresh = locked.covered.map(([query, ids, requiredFacts], index) => {
  const answerIds = [ids].flat().map(id => 'qa:' + id);
  const governed = answerIds.map(id => answers.get(id));
  const parents = [...new Set(governed.flatMap(answer => answer.refs.map(ref => ref.parentRecordId)))];
  const spans = governed.flatMap(answer => answer.refs.map(ref => answerSourceText(release.getRecord(ref.parentRecordId), ref).slice(ref.start, ref.end)));
  if (!requiredFacts.every(fact => spans.some(span => span.includes(fact)))) throw new Error('Unverifiable label: ' + query);
  return { id: 'locked-' + (index + 1), query, answerIds, parents, requiredFacts, expectedRoute: 'local',
    kind: Array.isArray(ids) ? 'multi-record' : /^Compare /.test(query) ? 'comparison' : 'natural' };
}).concat(locked.other.map(([query, expectedRoute], index) => ({
  id: 'locked-other-' + (index + 1), query, expectedRoute, kind: 'boundary', answerIds: [], parents: [], requiredFacts: [],
})));
if (fresh.some(row => faq.has(normalizeQuestion(row.query)))) throw new Error('Indexed FAQ overlap');
if (fresh.some(row => regression.rows.some(prior => normalizeQuestion(prior.query) === normalizeQuestion(row.query)))) throw new Error('Regression question overlap');
const sets = { regression: regression.rows, locked: fresh };
const inputQueries = new Set(Object.values(sets).flat().map(row => row.query));
const engineOptions = decide => ({ decide, rankCandidates(query) { inputQueries.add(query); } });
// Collect actual resolved clauses from both deterministic policies before encoding.
for (const decide of [undefined, decideWithReviewedFacets]) {
  const engine = createLocalAnswerEngine(release, engineOptions(decide));
  for (const row of Object.values(sets).flat()) engine.answer(row.query, { history: row.history });
}
memory.beforeEncoder = process.memoryUsage();
const loadStart = performance.now();
const encoder = await loadEncoder(modelDirectory);
const modelLoadMs = performance.now() - loadStart;
const indexStart = performance.now();
const index = await buildSemanticIndex(release, encoder);
const indexBuildMs = performance.now() - indexStart;
memory.afterIndex = process.memoryUsage();
const queryVectors = new Map();
const embedTimes = new Map();
for (const query of inputQueries) {
  const begin = performance.now();
  const [vector] = await encoder.embed([query]);
  queryVectors.set(query, vector);
  embedTimes.set(query, performance.now() - begin);
}
memory.afterQueryEncoding = process.memoryUsage();

const configurations = {
  A: { name: 'existing lexical + concepts' },
  B: { name: 'semantic with existing gate', semantic: true },
  C: { name: 'reciprocal rank fusion with existing gate', semantic: true, hybrid: true },
  D: { name: 'reciprocal rank fusion with reviewed qualifier forms and intent facets', semantic: true, hybrid: true, decide: decideWithReviewedFacets },
  E: { name: 'lexical with reviewed qualifier forms and intent facets', decide: decideWithReviewedFacets },
};
const percentile = (values, fraction) => values.length ? [...values].sort((a,b) => a-b)[Math.ceil(values.length * fraction) - 1] : null;
const mean = values => values.length ? values.reduce((sum,value) => sum + value,0) / values.length : null;
const route = decision => ({local_answer_accepted:'local', external_evidence_required:'repository', current_information_required:'current',
  ambiguous_question:'clarification', conflicting_knowledge:'clarification'})[decision] || 'gap';
const results = {};
for (const [key, config] of Object.entries(configurations)) {
  let measure = false;
  let used = new Set();
  let fallbackQueries = new Set();
  const rankCandidates = config.semantic ? (query, lexical, eligible) => {
    const vector = queryVectors.get(query);
    if (!vector) { if(measure)fallbackQueries.add(query); return; }
    if(measure)used.add(query);
    const semantic = index.rank(vector, eligible);
    return config.hybrid ? fuseRanks(lexical, semantic) : semantic;
  } : undefined;
  const engine = createLocalAnswerEngine(release, { rankCandidates, decide: config.decide });
  results[key] = { name: config.name };
  for (const [set, inputs] of Object.entries(sets)) {
    const rows = inputs.map(row => {
      const retrieved = engine.index.search(row.query);
      used = new Set();
      fallbackQueries = new Set();
      measure = true;
      const begin = performance.now();
      const result = engine.answer(row.query, { history: row.history });
      const executionMs = performance.now() - begin;
      measure = false;
      const parents = [...new Set(result.metadata.contextAssembly.selectedContextUnits.map(unit => unit.provenance.parentRecordId))];
      const decision = result.metadata.localAnswer.decision;
      const accepted = decision === 'local_answer_accepted';
      const complete = accepted && row.expectedRoute === 'local' && row.parents.every(id => parents.includes(id)) &&
        row.requiredFacts.every(fact => result.answer.includes(fact)) && result.metadata.contextCitationValidation.valid;
      const ranks = row.answerIds.map(id => (retrieved.findIndex(candidate => candidate.id === id) + 1) || null);
      return { id:row.id, query:row.query, kind:row.kind, expectedRoute:row.expectedRoute,
        expectedParents:row.parents, expectedFacts:row.requiredFacts, ranks, parents, decision,
        reason:result.metadata.localAnswer.reason, accepted, complete, routeCorrect:route(decision)===row.expectedRoute,
        latencyMs:executionMs + [...used].reduce((sum,q) => sum + embedTimes.get(q), 0),
        lexicalFallbackCount:fallbackQueries.size, answer:result.answer, citations:result.metadata.contextAssembly.citationMap };
    });
    const covered = rows.filter(row => row.expectedRoute === 'local');
    const routine = rows.filter(row => ['local','gap'].includes(row.expectedRoute));
    const rankable = covered.filter(row => row.ranks.length === 1 && row.kind !== 'followup');
    const hit = k => mean(rankable.map(row => Number(row.ranks[0] !== null && row.ranks[0] <= k)));
    const summary = {
      count: rows.length, covered: covered.length, overallRoutine: routine.length, complete: rows.filter(row => row.complete).length,
      accepted: rows.filter(row => row.accepted).length, incorrectOrIncompleteAcceptance:rows.filter(row => row.accepted&&!row.complete).length,
      routeCorrect:rows.filter(row => row.routeCorrect).length,
      byKind:Object.fromEntries([...new Set(rows.map(row=>row.kind))].map(kind => [kind, {
        total:rows.filter(row=>row.kind===kind).length, complete:rows.filter(row=>row.kind===kind&&row.complete).length }])),
      retrieval:{ singleTargetCount:rankable.length, hit1:hit(1), hit5:hit(5), hit12:hit(12), mrr:mean(rankable.map(row => row.ranks[0] ? 1/row.ranks[0] : 0)) },
      latencyMs:{ median:percentile(rows.map(row=>row.latencyMs),.5), p95:percentile(rows.map(row=>row.latencyMs),.95) },
      lexicalFallbackCount:rows.reduce((sum,row)=>sum+row.lexicalFallbackCount,0),
    };
    results[key][set] = {summary,rows};
  }
}
const throughFirstSemanticRequestMs = releaseMs + modelLoadMs + indexBuildMs + embedTimes.values().next().value;
const report = {
  release: release.releaseIdentity, corpus: release.corpusIdentity, modelSpec, embeddingIdentity:index.identity,
  lockedHash:sha256(locked), externalAttempts, independentlyReviewed:false,
  resources:{ node:process.version, platform:platform(), processor:cpus()[0]?.model, logicalCpus:cpus().length,
    releaseMs, modelLoadMs, indexBuildMs, throughFirstSemanticRequestMs, modelBytes:encoder.modelBytes,
    vectors:index.vectorCount, indexBytes:index.bytes, memory, cpu:process.cpuUsage(cpuStart),
    queryEmbeddingMs:{median:percentile([...embedTimes.values()],.5),p95:percentile([...embedTimes.values()],.95)} },
  results,
};
await encoder.dispose();
await mkdir(outputDirectory,{recursive:true});
const { join } = await import('node:path');
await writeFile(join(outputDirectory,'phase-4-semantic-evaluation.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({ resources:report.resources, externalAttempts,
  results:Object.fromEntries(Object.entries(results).map(([key,value])=>[key,{regression:value.regression.summary,locked:value.locked.summary}])) },null,2));
