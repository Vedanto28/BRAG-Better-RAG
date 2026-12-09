import {assertKnowledgeRelease} from './knowledgeRelease.js';
import {sha256} from './retrievalSnapshot.js';
import {EMBEDDING_SPEC,embeddingIdentity,createStrictEmbedder,validateEmbedding} from './experimentalEmbeddings.js';
import {compareChunkManifests} from './chunkingService.js';
const specHash=sha256(EMBEDDING_SPEC);
export const embeddingCacheKey=text=>sha256({text,spec:EMBEDDING_SPEC});
function cachedVector(text,cache){const entry=cache[embeddingCacheKey(text)];if(!entry)return null;
  if(entry.specHash!==specHash||entry.textHash!==sha256(text))throw new Error('Incompatible embedding checkpoint');return validateEmbedding(entry.values);}
export function planKnowledgeEmbeddings(release,{cache={},previousManifest=[]}={}){
  assertKnowledgeRelease(release);const missing=release.snapshot.chunks.filter(c=>!cachedVector(c.chunk_text,cache));
  return {releaseIdentity:release.releaseIdentity,corpusIdentity:release.corpusIdentity,embeddingIdentity:embeddingIdentity(release.corpusIdentity),spec:EMBEDDING_SPEC,
    totalChunks:release.snapshot.chunks.length,reusableCachedChunks:release.snapshot.chunks.length-missing.length,requestsWithoutRetries:missing.length,
    conservativeInputUnits:missing.reduce((n,c)=>n+Buffer.byteLength(c.chunk_text,'utf8')+256,0),
    changes:compareChunkManifests(previousManifest,release.snapshot.manifest),providerCalled:false,databaseConnected:false,
    cost:'No price is assumed. Execution requires explicit request and USD estimate limits plus an operator-reviewed per-million input-unit price.'};
}
export async function prepareExpandedEmbeddingRows(release,{authorizedNonProduction=false,apiKey,requestEmbedding,cache={},maxRequests,maxCostUsd,pricePerMillionInputUnits,onCheckpoint=async()=>{},signal}={}){
  assertKnowledgeRelease(release);
  if(authorizedNonProduction!==true||(!apiKey&&!requestEmbedding)||!Number.isInteger(maxRequests)||maxRequests<1||
    !Number.isFinite(maxCostUsd)||maxCostUsd<=0||!Number.isFinite(pricePerMillionInputUnits)||pricePerMillionInputUnits<=0)throw new Error('Dedicated embedding authorization and cost limits required');
  let calls=0,reservedCostUsd=0,model;
  const embedder=createStrictEmbedder({corpusIdentity:release.corpusIdentity,cacheSize:0,timeoutMs:15000,maxRetries:1,requestEmbedding:async args=>{
    const cost=(Buffer.byteLength(args.request.content.parts[0].text,'utf8')+256)*pricePerMillionInputUnits/1e6;
    if(calls>=maxRequests||reservedCostUsd+cost>maxCostUsd)throw Object.assign(new Error('Embedding execution budget exhausted'),{code:'embedding_budget_exhausted'});
    calls++;reservedCostUsd+=cost;
    if(requestEmbedding)return requestEmbedding(args);
    if(!model){const {GoogleGenerativeAI}=await import('@google/generative-ai');model=new GoogleGenerativeAI(apiKey).getGenerativeModel({model:EMBEDDING_SPEC.model});}
    return model.embedContent(args.request,{signal:args.signal});
  }});
  const rows=[];
  for(const chunk of release.snapshot.chunks){
    if(signal?.aborted)throw new Error('request_cancelled');
    let values=cachedVector(chunk.chunk_text,cache);
    if(!values){values=await embedder.embed(chunk.chunk_text,{signal});cache[embeddingCacheKey(chunk.chunk_text)]={specHash,textHash:sha256(chunk.chunk_text),values:[...values]};await onCheckpoint(structuredClone(cache));}
    rows.push({...chunk,embedding:[...values]});
  }
  return {rows,calls,reservedCostUsd,embeddingIdentity:embedder.compatibilityIdentity,complete:rows.length===release.snapshot.chunks.length};
}
