import { readFile, writeFile } from 'node:fs/promises';
import { loadKnowledgeRelease } from '../src/rag/knowledgeRelease.js';
import { buildQuestionAnswerIndex } from '../src/rag/questionAnswerIndex.js';
import { analyzeQuestion } from '../src/rag/questionAnalyzer.js';
import { decideAnswerSufficiency } from '../src/rag/answerSufficiency.js';
import { answerSourceText } from '../src/rag/answerSource.js';
import { assessAnswerFacets } from '../src/rag/answerConcepts.js';
import { tokenizeTechnical } from '../src/rag/lexicalRetrieval.js';

const docs = new URL('../../docs/rag-2.0/', import.meta.url);
const baseline = JSON.parse(await readFile(new URL('phase-4-quality-benchmark-results.json', docs)));
const release = await loadKnowledgeRelease();
const index = buildQuestionAnswerIndex(release);
const rows = baseline.rows.filter(row => row.expectedRoute === 'local' && !row.accepted).map(row => {
  const analysis = analyzeQuestion(row.query, { history: row.history });
  const refKind = analysis.codeRequired ? 'codeRefs' : analysis.detail === 'detailed' ? 'detailedRefs' : 'refs';
  const ranked = index.search(row.query, { refKind });
  const targets = row.answerIds.map(id => {
    const candidate = index.describeCandidate(id, row.query);
    if (!candidate) return { id, exists: false };
    const refs = candidate.answer[refKind] || [];
    return {
      id, exists: true,
      rank: (ranked.findIndex(item => item.id === id) + 1) || null,
      requestedFormatAvailable: refs.length > 0,
      spans: refs.map(ref => answerSourceText(release.getRecord(ref.parentRecordId), ref).slice(ref.start, ref.end)),
      gate: decideAnswerSufficiency(analysis, [{ ...candidate, matchType: 'lexical_candidate' }], release),
      qualifierAudit: assessAnswerFacets(analysis, candidate, tokenizeTechnical),
    };
  });
  const factsPresentInPinnedSpans = row.requiredFacts.every(fact => targets.some(target => target.spans?.some(span => span.includes(fact))));
  const oracleAccepts = targets.every(target => target.gate?.status === 'local_answer_accepted');
  const diagnosticReason = targets.flatMap(target => target.gate?.reason || []);
  let cause = 'sufficiency';
  if (['followup', 'compound', 'definition-comparison'].includes(row.kind)) cause = 'composition';
  else if (!factsPresentInPinnedSpans) cause = 'missing_knowledge';
  else if (oracleAccepts && targets.some(target => !target.rank)) cause = 'retrieval';
  else if (oracleAccepts && row.decision === 'ambiguous_question') cause = 'ambiguity';
  else if (diagnosticReason.includes('intent_mismatch')) cause = 'intent';
  return { id: row.id, query: row.query, kind: row.kind, baselineDecision: row.decision, baselineReason: row.reason,
    factsPresentInPinnedSpans, oracleAccepts, cause, targets };
});
const counts = Object.fromEntries(['retrieval','intent','sufficiency','missing_knowledge','ambiguity','composition'].map(cause => [cause, rows.filter(row => row.cause === cause).length]));
const summary = { rows: rows.length, allExpectedIdsExist: rows.filter(row => row.targets.every(t => t.exists)).length,
  factsPresentInPinnedSpans: rows.filter(row => row.factsPresentInPinnedSpans).length,
  allTargetsInTop12: rows.filter(row => row.targets.every(t => t.rank)).length,
  oracleAccepts: rows.filter(row => row.oracleAccepts).length, counts };
await writeFile(new URL('phase-4-semantic-oracle.json', docs), JSON.stringify({ summary, rows,
  method: 'Direct governed candidates evaluated with unchanged sufficiency. Exact FAQ matching is never fabricated. Composed and follow-up questions are classified separately because their raw query is not the resolved subquestion. Span coverage measures labelled verbatim spans, with no independent factual adjudication.' }, null, 2) + '\n');
console.log(summary);
