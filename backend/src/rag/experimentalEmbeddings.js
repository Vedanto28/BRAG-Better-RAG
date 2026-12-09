import { sha256, retrievalError, deepFreeze, assertRetrievalSnapshot } from './retrievalSnapshot.js';

export const EMBEDDING_SPEC = deepFreeze({ model: 'gemini-embedding-001', dimensions: 768,
  request: { outputDimensionality: 768, trim: true, maxCharacters: 8000, taskType: null } });
export const embeddingIdentity = (corpusIdentity, spec = EMBEDDING_SPEC) => sha256({ corpusIdentity, spec });
export function validateEmbedding(vector) {
  if (!Array.isArray(vector) || vector.length !== 768 || !vector.every(n => typeof n === 'number' && Number.isFinite(n)) ||
      !Number.isFinite(vector.reduce((sum, n) => sum + n * n, 0)) || vector.reduce((sum, n) => sum + n * n, 0) <= 0) throw retrievalError('invalid_embedding');
  return vector;
}
export function createStrictEmbedder({ corpusIdentity, apiKey, requestEmbedding, cacheSize = 256, timeoutMs=5000,maxRetries=1,retryBaseMs=100 } = {}) {
  if (!/^[a-f0-9]{64}$/.test(corpusIdentity || '') || !Number.isInteger(cacheSize) || cacheSize < 0 || cacheSize > 10000) throw retrievalError('invalid_embedding_configuration');
  const compatibilityIdentity = embeddingIdentity(corpusIdentity);
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000||!Number.isInteger(maxRetries)||maxRetries<0||maxRetries>3||!Number.isInteger(retryBaseMs)||retryBaseMs<0||retryBaseMs>1000)throw retrievalError('invalid_embedding_configuration');
  const cache = new Map();
  let model;
  return Object.freeze({ corpusIdentity, compatibilityIdentity, spec: EMBEDDING_SPEC,
    async embed(text, { signal } = {}) {
      if (typeof text !== 'string' || !text.trim()) throw retrievalError('invalid_embedding_input');
      if (signal?.aborted) throw retrievalError('query_cancelled');
      const key = sha256({ text, compatibilityIdentity });
      if (cache.has(key)) return [...cache.get(key)];
      const controller=new AbortController();
      const parentAbort=()=>controller.abort();signal?.addEventListener('abort',parentAbort,{once:true});
      const timer=setTimeout(()=>controller.abort(),timeoutMs);
      const cancelled=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(retrievalError(signal?.aborted?'query_cancelled':'embedding_timeout')),{once:true}));
      try {
        const request = { content: { parts: [{ text: text.trim().slice(0, 8000) }] }, outputDimensionality: 768 };
        let response;
        const operation=async()=>{
          for(let attempt=0;;attempt++){
            if(controller.signal.aborted)throw retrievalError(signal?.aborted?'query_cancelled':'embedding_timeout');
            try{
              if(requestEmbedding)return await requestEmbedding({model:EMBEDDING_SPEC.model,request,signal:controller.signal});
              if(!apiKey)throw retrievalError('embedding_unavailable');
              if(!model){const {GoogleGenerativeAI}=await import('@google/generative-ai');model=new GoogleGenerativeAI(apiKey).getGenerativeModel({model:EMBEDDING_SPEC.model});}
              return await model.embedContent(request,{signal:controller.signal});
            }catch(error){
              if(![429,503].includes(error.status)||attempt>=maxRetries)throw error.status===429?retrievalError('embedding_rate_limited'):error;
              await Promise.race([new Promise(resolve=>setTimeout(resolve,retryBaseMs*2**attempt)),cancelled]);
            }
          }
        };
        response=await Promise.race([operation(),cancelled]);
        const values = validateEmbedding(response?.embedding?.values);
        if (signal?.aborted) throw retrievalError('query_cancelled');
        if (cacheSize) { if (cache.size >= cacheSize) cache.delete(cache.keys().next().value); cache.set(key, [...values]); }
        return [...values];
      } catch (error) {
        throw retrievalError(['invalid_embedding','embedding_unavailable','query_cancelled','embedding_timeout','embedding_rate_limited','embedding_budget_exhausted'].includes(error.code)?error.code:'embedding_failure');
      }finally{clearTimeout(timer);signal?.removeEventListener('abort',parentAbort);}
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
