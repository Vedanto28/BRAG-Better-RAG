import { loadMetadataCorpus } from '../../src/rag/metadataCorpus.js';
import { buildRetrievalSnapshot } from '../../src/rag/retrievalSnapshot.js';
import { createStrictEmbedder } from '../../src/rag/experimentalEmbeddings.js';

export const corpus = await loadMetadataCorpus();
export const snapshot = buildRetrievalSnapshot(corpus);
export const vector = () => [1, ...Array(767).fill(0)];
export const config = { authorizedNonProduction: true, connectionString: 'postgresql://fixture:fixture@127.0.0.1/brag_experimental_test' };
export const embedderFor = snap => createStrictEmbedder({ corpusIdentity: snap.corpusIdentity,
  requestEmbedding: async () => ({ embedding: { values: vector() } }) });

// SQL contract fixture only: never opens a socket or loads the production connector.
export class FakePgClient {
  generations = new Map(); rows = new Map(); calls = [];
  async query({ text, values: v = [] }) {
    this.calls.push({ text, values: v });
    if (text === 'BEGIN') this.backup = structuredClone({ generations: this.generations, rows: this.rows });
    if (text === 'ROLLBACK') { this.generations = this.backup.generations; this.rows = this.backup.rows; }
    if (text.includes('INSERT INTO brag_experimental.vector_generations')) {
      if (!this.generations.has(v[0])) this.generations.set(v[0], { generation_id: v[0], corpus_identity: v[1], embedding_identity: v[2], expected_count: v[3], manifest: JSON.parse(v[4]), ready: false });
    } else if (text.includes('INSERT INTO brag_experimental.vector_chunks')) {
      const key = `${v[0]}|${v[3]}`;
      if (!this.rows.has(key)) this.rows.set(key, { generation_id: v[0], corpus_identity: v[1], embedding_identity: v[2], id: v[3], chunk_text: v[4], category: v[5], source: v[6], metadata: JSON.parse(v[7]), embedding: JSON.parse(v[8]) });
    } else if (text.startsWith('UPDATE brag_experimental.vector_generations')) this.generations.get(v[0]).ready = true;
    else if (text.startsWith('SELECT * FROM brag_experimental.vector_generations')) return { rows: this.generations.has(v[0]) ? [this.generations.get(v[0])] : [] };
    else if (text.includes('embedding::text AS embedding')) return { rows: [...this.rows.values()].filter(row => row.generation_id === v[0]) };
    else if (text.includes('AS score FROM brag_experimental.vector_chunks')) {
      const q = JSON.parse(v[4]);
      return { rows: [...this.rows.values()].filter(row => row.generation_id === v[0] && row.corpus_identity === v[1] && row.embedding_identity === v[2] && v[3].includes(row.id))
        .map(row => ({ ...row, score: row.embedding.reduce((n, x, i) => n + x * q[i], 0) / Math.sqrt(row.embedding.reduce((n, x) => n + x*x, 0) * q.reduce((n,x) => n+x*x,0)) }))
        .filter(row => row.score >= v[5]).sort((a,b) => b.score-a.score || (a.id < b.id ? -1 : 1)).slice(0,v[6]) };
    }
    return { rows: [], rowCount: 0 };
  }
}
