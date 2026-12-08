import { query as dbQuery, getPool } from '../db/connection.js';
import { generateEmbedding } from './embeddingService.js';
import { retrieveKeywordContext } from './keywordRagService.js';
import { retrieveWithSources, fuseHybridResults } from './retrievalEngine.js';

const VECTOR_SIMILARITY_THRESHOLD = 0.55;
const retrievalError = code => Object.assign(new Error(code), { code });

export async function searchVectorKnowledge(queryText, limit = 4) {
  try {
    if (!await getPool()) throw retrievalError('database_unavailable');
  } catch {
    throw retrievalError('database_unavailable');
  }
  let embedding;
  try {
    embedding = await generateEmbedding(queryText);
  } catch {
    throw retrievalError('embedding_failure');
  }
  try {
    const result = await dbQuery(
      `SELECT id, chunk_text, category, source, metadata,
        (1 - (embedding <=> $1::vector)) AS score
       FROM knowledge_chunks
       WHERE (1 - (embedding <=> $1::vector)) >= $2
       ORDER BY embedding <=> $1::vector ASC
       LIMIT $3`,
      [`[${embedding.join(',')}]`, VECTOR_SIMILARITY_THRESHOLD, limit]
    );
    return result.rows.map(row => ({ ...row, score: parseFloat(row.score) || 0 }));
  } catch (err) {
    const unavailable = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN',
      '08001', '08003', '08006', '57P01'].includes(err.code);
    throw retrievalError(unavailable ? 'database_unavailable' : 'vector_search_failure');
  }
}

export { fuseHybridResults };

export function retrieveHybridContext(userQuery, sources = {}) {
  return retrieveWithSources(userQuery, {
    vectorSearch: sources.vectorSearch || searchVectorKnowledge,
    keywordSearch: sources.keywordSearch || retrieveKeywordContext,
    limit: sources.limit
  });
}
