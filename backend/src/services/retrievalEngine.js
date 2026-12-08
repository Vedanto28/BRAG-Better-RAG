import { AI_CONFIG } from '../utils/config.js';
import { normalizeChunk, isDiagnosticChunk } from './retrievalContract.js';

const RRF_K = 60;

export function fuseHybridResults(vectorMatches = [], keywordMatches = [], topN = 3) {
  const scores = new Map();
  const chunks = new Map();
  for (const [rank, match] of vectorMatches.entries()) {
    const chunk = normalizeChunk(match);
    chunks.set(chunk.id, chunk);
    scores.set(chunk.id, (scores.get(chunk.id) || 0) + 1.2 / (RRF_K + rank + 1));
  }
  for (const [rank, match] of keywordMatches.entries()) {
    const chunk = normalizeChunk(match);
    if (!chunks.has(chunk.id)) chunks.set(chunk.id, chunk);
    scores.set(chunk.id, (scores.get(chunk.id) || 0) + 1 / (RRF_K + rank + 1));
  }
  return [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a))
    .slice(0, topN).map(id => ({ ...chunks.get(id), fusedScore: scores.get(id) }));
}

export function buildRetrievalResult({ vectorMatches = [], keywordMatches = [], vectorStatus = 'success', fallbackReason = null, limit = AI_CONFIG.MAX_RAG_RESULTS || 3 }) {
  const chunks = vectorMatches.length && keywordMatches.length
    ? fuseHybridResults(vectorMatches, keywordMatches, limit)
    : (vectorMatches.length ? vectorMatches : keywordMatches).slice(0, limit).map(normalizeChunk);
  const generalContext = chunks.filter(chunk => !isDiagnosticChunk(chunk)).map(chunk => chunk.chunk_text).join('\n\n');
  const debuggingContext = chunks.filter(isDiagnosticChunk).map(chunk => chunk.chunk_text).join('\n\n');
  const retrievalMethod = vectorMatches.length ? (keywordMatches.length ? 'hybrid' : 'vector')
    : (keywordMatches.length ? 'keyword' : 'none');
  const status = vectorStatus === 'success' ? (chunks.length ? 'success' : 'empty') : 'degraded';
  return { chunks, generalContext, debuggingContext, retrievalMethod,
    vectorMatchesCount: vectorMatches.length, keywordMatchesCount: keywordMatches.length,
    status, fallbackReason: fallbackReason || (retrievalMethod === 'keyword' ? 'no_vector_matches' : null) };
}

export async function retrieveWithSources(query, { vectorSearch, keywordSearch, limit = AI_CONFIG.MAX_RAG_RESULTS || 3 }) {
  if (!query || typeof query !== 'string' || !query.trim()) return buildRetrievalResult({ limit });
  const [vectorOutcome, keywordOutcome] = await Promise.allSettled([
    vectorSearch(query.trim(), limit), keywordSearch(query.trim())
  ]);
  if (keywordOutcome.status === 'rejected') throw keywordOutcome.reason;
  const vectorStatus = vectorOutcome.status === 'rejected' ? 'failed' : 'success';
  const fallbackReason = vectorStatus === 'failed'
    ? (['embedding_failure', 'database_unavailable'].includes(vectorOutcome.reason?.code)
      ? vectorOutcome.reason.code : 'vector_search_failure') : null;
  return buildRetrievalResult({
    vectorMatches: vectorStatus === 'success' ? vectorOutcome.value : [],
    keywordMatches: keywordOutcome.value.chunks, vectorStatus, fallbackReason, limit
  });
}
