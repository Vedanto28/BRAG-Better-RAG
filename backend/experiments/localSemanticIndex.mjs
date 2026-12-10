import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { sha256 } from '../src/rag/retrievalSnapshot.js';
import { answerSourceText } from '../src/rag/answerSource.js';

export const modelSpec = Object.freeze({
  repository: 'Xenova/all-MiniLM-L6-v2',
  revision: '751bff37182d3f1213fa05d7196b954e230abad9',
  transformers: '3.8.1',
  dtype: 'q8',
  pooling: 'attention-masked mean, L2 normalized',
  maxTokens: 256,
  dimensions: 384,
  files: {
    'config.json': '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
    'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
    'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
    'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
  },
});

export async function loadEncoder(directory) {
  const root = resolve(directory);
  const model = join(root, 'model');
  let modelBytes = 0;
  for (const [name, expected] of Object.entries(modelSpec.files)) {
    const bytes = await readFile(join(model, name));
    const { createHash } = await import('node:crypto');
    if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('Unexpected model file: ' + name);
    modelBytes += bytes.length;
  }
  const require = createRequire(join(root, 'package.json'));
  const { env, pipeline } = require('@huggingface/transformers');
  if (env.version !== modelSpec.transformers) throw new Error('Unexpected Transformers.js version: ' + env.version);
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.useFSCache = false;
  const encoder = await pipeline('feature-extraction', model, {
    local_files_only: true, device: 'cpu', dtype: modelSpec.dtype,
    session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
  });
  encoder.tokenizer.model_max_length = modelSpec.maxTokens;
  return {
    modelBytes,
    async embed(texts) {
      const tensor = await encoder(texts, { pooling: 'mean', normalize: true });
      return tensor.tolist().map(values => {
        if (values.length !== modelSpec.dimensions || values.some(value => !Number.isFinite(value))) throw new Error('Invalid embedding');
        return Float32Array.from(values);
      });
    },
    dispose: () => encoder.dispose(),
  };
}

export async function buildSemanticIndex(release, encoder) {
  // Each governed phrasing has its own vector. The answer body is indexed separately
  // so long diagnostic spans cannot truncate the governed questions.
  const records = release.answers.flatMap(answer => [
    answer.question, ...answer.variations,
    answer.refs.map(ref => answerSourceText(release.getRecord(ref.parentRecordId), ref).slice(ref.start, ref.end)).join('\n'),
  ].map(text => ({ id: answer.id, text })));
  const identity = sha256({ release: release.releaseIdentity, model: modelSpec, implementation: 'max-over-phrasings-and-body-v1', records });
  const vectors = [];
  for (let offset = 0; offset < records.length; offset += 8) {
    vectors.push(...await encoder.embed(records.slice(offset, offset + 8).map(row => row.text)));
  }
  return {
    identity, vectorCount: vectors.length, bytes: vectors.length * modelSpec.dimensions * 4,
    rank(queryVector, eligibleIds) {
      const candidates = new Set(eligibleIds);
      const scores = new Map();
      for (let i = 0; i < vectors.length; i++) {
        const id = records[i].id;
        if (!candidates.has(id)) continue;
        let score = 0;
        for (let j = 0; j < queryVector.length; j++) score += queryVector[j] * vectors[i][j];
        scores.set(id, Math.max(scores.get(id) ?? -Infinity, score));
      }
      return [...scores].map(([id, score]) => ({ id, score })).sort((a,b) => b.score - a.score || a.id.localeCompare(b.id));
    },
  };
}

export function fuseRanks(lexical, semantic) {
  const scores = new Map();
  for (const lane of [lexical, semantic.slice(0, 12)]) {
    lane.forEach(({ id }, rank) => scores.set(id, (scores.get(id) || 0) + 1 / (60 + rank + 1)));
  }
  return [...scores].map(([id, score]) => ({id, score})).sort((a,b) => b.score - a.score || a.id.localeCompare(b.id));
}
