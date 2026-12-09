import { assertCandidate, retrievalError, assertRetrievalSnapshot } from './retrievalSnapshot.js';
import { canonicalSerialize } from './chunkMetadata.js';
import { EMBEDDING_SPEC, embeddingIdentity, validateEmbedding } from './experimentalEmbeddings.js';

// No dotenv, process.env or production connection import. Local-only by design.
export function validateExperimentalDatabaseConfig(config) {
  try {
    if (config?.authorizedNonProduction !== true || typeof config.connectionString !== 'string') throw new Error();
    const url = new URL(config.connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        !/^\/brag_experimental(?:_[a-z0-9_]+)?$/.test(url.pathname) || !url.username || !url.password || url.search || url.hash || Number(url.port || 5432) < 1) throw new Error();
    return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 5432), database: url.pathname.slice(1),
      user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), connectionTimeoutMillis: 2000,
      statement_timeout: 2000, query_timeout: 2500, ssl: false, application_name: 'brag-experimental' };
  } catch { throw retrievalError('experimental_database_configuration_required'); }
}
export async function connectExperimentalVectorStore({ config, snapshot, embedder }) {
  const connection = validateExperimentalDatabaseConfig(config);
  const { Client } = await import('pg');
  const client = new Client(connection);
  // Connection loss must become a safe failed lane, never an unhandled EventEmitter error.
  client.on('error', () => {});
  try { await client.connect(); return createExperimentalVectorStore({ config, client, snapshot, embedder, close: () => client.end() }); }
  catch { await client.end().catch(() => {}); throw retrievalError('experimental_database_unavailable'); }
}

export function createExperimentalVectorStore({ config, client, snapshot, embedder, close = async () => {} }) {
  validateExperimentalDatabaseConfig(config);
  assertRetrievalSnapshot(snapshot);
  if (!client || typeof client.query !== 'function' || embedder?.corpusIdentity !== snapshot.corpusIdentity || embedder?.compatibilityIdentity !== embeddingIdentity(snapshot.corpusIdentity) ||
      canonicalSerialize(embedder.spec) !== canonicalSerialize(EMBEDDING_SPEC)) throw retrievalError('embedding_identity_mismatch');
  const generationId = embedder.compatibilityIdentity;
  let staging = false;
  const query = async (text, values = []) => { try { return await client.query({ text, values, query_timeout: 2500 }); } catch { throw retrievalError('vector_store_failure'); } };
  const parseVector = value => { try { return validateEmbedding(typeof value === 'string' ? JSON.parse(value) : value); } catch { throw retrievalError('invalid_embedding'); } };
  function verifyRows(rows) {
    if (rows.length !== snapshot.chunks.length) throw retrievalError('incomplete_vector_generation');
    const seen = new Set();
    for (const row of rows) {
      if (row.generation_id !== generationId || row.corpus_identity !== snapshot.corpusIdentity || row.embedding_identity !== generationId || seen.has(row.id)) throw retrievalError('mixed_vector_generation');
      assertCandidate(snapshot, row); parseVector(row.embedding); seen.add(row.id);
    }
    if (seen.size !== snapshot.chunks.length) throw retrievalError('incomplete_vector_generation');
  }
  async function verifyGeneration({ preparing = false } = {}) {
    const generation = (await query('SELECT * FROM brag_experimental.vector_generations WHERE generation_id=$1', [generationId])).rows[0];
    if (!generation || generation.corpus_identity !== snapshot.corpusIdentity || generation.embedding_identity !== generationId ||
        generation.expected_count !== snapshot.chunks.length || canonicalSerialize(generation.manifest) !== canonicalSerialize(snapshot.manifest) || (!preparing && generation.ready !== true)) throw retrievalError('incomplete_vector_generation');
    const rows = (await query('SELECT generation_id,corpus_identity,embedding_identity,id,chunk_text,category,source,metadata,embedding::text AS embedding FROM brag_experimental.vector_chunks WHERE generation_id=$1 ORDER BY id', [generationId])).rows;
    verifyRows(rows);
    return { generationId, count: rows.length, ready: generation.ready };
  }
  return Object.freeze({ corpusIdentity: snapshot.corpusIdentity, embeddingIdentity: generationId, generationId, close,
    async initialize({ allowSchemaCreation = false } = {}) {
      if (allowSchemaCreation !== true) throw retrievalError('schema_creation_not_authorized');
      await query('CREATE SCHEMA IF NOT EXISTS brag_experimental');
      // pgvector must be provisioned explicitly in this disposable DB by its operator.
      await query(`CREATE TABLE IF NOT EXISTS brag_experimental.vector_generations (
        generation_id text PRIMARY KEY, corpus_identity text NOT NULL, embedding_identity text NOT NULL,
        expected_count integer NOT NULL, manifest jsonb NOT NULL, ready boolean NOT NULL DEFAULT false)`);
      await query(`CREATE TABLE IF NOT EXISTS brag_experimental.vector_chunks (
        generation_id text NOT NULL REFERENCES brag_experimental.vector_generations(generation_id),
        corpus_identity text NOT NULL, embedding_identity text NOT NULL, id text NOT NULL,
        chunk_text text NOT NULL, category text NOT NULL, source text NOT NULL, metadata jsonb NOT NULL,
        embedding vector(768) NOT NULL, PRIMARY KEY (generation_id,id))`);
    },
    verifyGeneration,
    async stage(rows) {
      // All embedding preparation and validation finishes before any SQL write.
      if (!Array.isArray(rows) || rows.length !== snapshot.chunks.length) throw retrievalError('incomplete_embedding_preparation');
      const ids = new Set();
      for (const row of rows) { assertCandidate(snapshot, row); validateEmbedding(row.embedding); ids.add(row.id); }
      if (ids.size !== rows.length) throw retrievalError('incomplete_embedding_preparation');
      // A dedicated pg Client owns the transaction; do not interleave another staging operation.
      if (staging) throw retrievalError('vector_generation_preparing');
      staging = true;
      try {
        await query('BEGIN');
        await query('SELECT pg_advisory_xact_lock(hashtext($1))', [generationId]);
        await query(`INSERT INTO brag_experimental.vector_generations (generation_id,corpus_identity,embedding_identity,expected_count,manifest)
          VALUES ($1,$2,$3,$4,$5::jsonb) ON CONFLICT (generation_id) DO NOTHING`, [generationId, snapshot.corpusIdentity, generationId, rows.length, JSON.stringify(snapshot.manifest)]);
        for (const row of rows) await query(`INSERT INTO brag_experimental.vector_chunks
          (generation_id,corpus_identity,embedding_identity,id,chunk_text,category,source,metadata,embedding)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::vector) ON CONFLICT (generation_id,id) DO NOTHING`,
        [generationId, snapshot.corpusIdentity, generationId, row.id, row.chunk_text, row.category, row.source, JSON.stringify(row.metadata), JSON.stringify(row.embedding)]);
        await verifyGeneration({ preparing: true });
        await query('UPDATE brag_experimental.vector_generations SET ready=true WHERE generation_id=$1', [generationId]);
        await query('COMMIT');
        return { generationId, staged: rows.length };
      } catch (error) { await query('ROLLBACK').catch(() => {}); throw retrievalError(error.code || 'vector_staging_failure'); }
      finally { staging = false; }
    },
    async search(queryText, { eligibleIds, limit = 12, threshold = 0.55, signal } = {}) {
      if (staging) throw retrievalError('vector_generation_preparing');
      if (!Array.isArray(eligibleIds) || eligibleIds.some(id => !snapshot.getChunk(id)) || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isFinite(threshold) || threshold < -1 || threshold > 1) throw retrievalError('invalid_vector_request');
      if (signal?.aborted) throw retrievalError('query_cancelled');
      if (!eligibleIds.length) return [];
      await verifyGeneration();
      const vector = validateEmbedding(await embedder.embed(queryText, { signal }));
      const result = await query(`SELECT generation_id,corpus_identity,embedding_identity,id,chunk_text,category,source,metadata,
        (1-(embedding <=> $5::vector)) AS score FROM brag_experimental.vector_chunks
        WHERE generation_id=$1 AND corpus_identity=$2 AND embedding_identity=$3 AND id=ANY($4::text[])
        AND (1-(embedding <=> $5::vector)) >= $6 ORDER BY embedding <=> $5::vector,id LIMIT $7`,
      [generationId, snapshot.corpusIdentity, generationId, eligibleIds, JSON.stringify(vector), threshold, limit]);
      if (signal?.aborted) throw retrievalError('query_cancelled');
      return result.rows.map(row => {
        if (row.generation_id !== generationId || row.corpus_identity !== snapshot.corpusIdentity || row.embedding_identity !== generationId || !eligibleIds.includes(row.id)) throw retrievalError('mixed_vector_generation');
        const chunk = assertCandidate(snapshot, row);
        const score = Number(row.score);
        if (!Number.isFinite(score) || score < threshold || score > 1) throw retrievalError('invalid_vector_score');
        return { ...chunk, score };
      });
    }
  });
}
