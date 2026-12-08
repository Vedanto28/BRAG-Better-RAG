import { sha256, retrievalError, deepFreeze, assertRetrievalSnapshot } from './retrievalSnapshot.js';

export const EMBEDDING_SPEC = deepFreeze({ model: 'gemini-embedding-001', dimensions: 768,
  request: { outputDimensionality: 768, trim: true, maxCharacters: 8000, taskType: null } });
export const embeddingIdentity = (corpusIdentity, spec = EMBEDDING_SPEC) => sha256({ corpusIdentity, spec });
export function validateEmbedding(vector) {
  if (!Array.isArray(vector) || vector.length !== 768 || !vector.every(n => typeof n === 'number' && Number.isFinite(n)) ||
      !Number.isFinite(vector.reduce((sum, n) => sum + n * n, 0)) || vector.reduce((sum, n) => sum + n * n, 0) <= 0) throw retrievalError('invalid_embedding');
  return vector;
}
export function createStrictEmbedder({ corpusIdentity, apiKey, requestEmbedding, cacheSize = 256 } = {}) {
  if (!/^[a-f0-9]{64}$/.test(corpusIdentity || '') || !Number.isInteger(cacheSize) || cacheSize < 0 || cacheSize > 10000) throw retrievalError('invalid_embedding_configuration');
  const compatibilityIdentity = embeddingIdentity(corpusIdentity);
  const cache = new Map();
  let model;
  return Object.freeze({ corpusIdentity, compatibilityIdentity, spec: EMBEDDING_SPEC,
    async embed(text, { signal } = {}) {
      if (typeof text !== 'string' || !text.trim()) throw retrievalError('invalid_embedding_input');
      if (signal?.aborted) throw retrievalError('query_cancelled');
      const key = sha256({ text, compatibilityIdentity });
      if (cache.has(key)) return [...cache.get(key)];
      try {
        const request = { content: { parts: [{ text: text.trim().slice(0, 8000) }] }, outputDimensionality: 768 };
        let response;
        if (requestEmbedding) response = await requestEmbedding({ model: EMBEDDING_SPEC.model, request, signal });
        else {
          if (!apiKey) throw retrievalError('embedding_unavailable');
          if (!model) { const { GoogleGenerativeAI } = await import('@google/generative-ai'); model = new GoogleGenerativeAI(apiKey).getGenerativeModel({ model: EMBEDDING_SPEC.model }); }
          response = await model.embedContent(request);
        }
        const values = validateEmbedding(response?.embedding?.values);
        if (signal?.aborted) throw retrievalError('query_cancelled');
        if (cacheSize) { if (cache.size >= cacheSize) cache.delete(cache.keys().next().value); cache.set(key, [...values]); }
        return [...values];
      } catch (error) {
        throw retrievalError(['invalid_embedding', 'embedding_unavailable', 'query_cancelled'].includes(error.code) ? error.code : 'embedding_failure');
      }
    }
  });
}

export async function prepareEmbeddingRows(snapshot, embedder, { signal } = {}) {
  assertRetrievalSnapshot(snapshot);
  if (embedder.corpusIdentity !== snapshot.corpusIdentity || embedder.compatibilityIdentity !== embeddingIdentity(snapshot.corpusIdentity)) throw retrievalError('embedding_identity_mismatch');
  const rows = [];
  for (const chunk of snapshot.chunks) rows.push({ ...chunk, embedding: validateEmbedding(await embedder.embed(chunk.chunk_text, { signal })) });
  return rows;
}
