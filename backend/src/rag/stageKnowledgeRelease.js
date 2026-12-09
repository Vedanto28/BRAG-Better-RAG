// Manual isolated preparation. No dotenv and no production credential fallback.
import {readFile,writeFile,mkdir,rename,open,unlink} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {loadKnowledgeRelease} from './knowledgeRelease.js';
import {planKnowledgeEmbeddings,prepareExpandedEmbeddingRows} from './knowledgeEmbeddingPlan.js';
import {createStrictEmbedder} from './experimentalEmbeddings.js';
import {connectExperimentalVectorStore,validateExperimentalDatabaseConfig} from './experimentalVectorStore.js';
export async function stageKnowledgeRelease({execute=false,initialize=false,env=process.env}={}){
  const release=await loadKnowledgeRelease(),directory=new URL('../../.brag-cache/',import.meta.url),file=new URL('knowledge-embeddings.json',directory);
  let cache={};try{cache=JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw new Error('Invalid private embedding checkpoint');}
  const previous=JSON.parse(await readFile(new URL('../../../docs/rag-2.0/phase-3b-manifest.json',import.meta.url),'utf8'));
  const plan=planKnowledgeEmbeddings(release,{cache,previousManifest:Array.isArray(previous)?previous:previous.manifest||[]});
  if(!execute)return plan;
  if(env.BRAG_EXPERIMENTAL_LIVE_AUTHORIZED!=='true'||!env.BRAG_EXPERIMENTAL_GEMINI_API_KEY)throw new Error('Dedicated isolated embedding authorization required');
  const config={authorizedNonProduction:true,connectionString:env.BRAG_EXPERIMENTAL_DATABASE_URL};validateExperimentalDatabaseConfig(config);
  await mkdir(directory,{recursive:true});const lockUrl=new URL('knowledge-embeddings.lock',directory),lock=await open(lockUrl,'wx');
  let store;
  try{
    // Reload under the exclusive lock; another preparer may have advanced it.
    try{cache=JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw new Error('Invalid private embedding checkpoint');}
    const prepared=await prepareExpandedEmbeddingRows(release,{authorizedNonProduction:true,apiKey:env.BRAG_EXPERIMENTAL_GEMINI_API_KEY,cache,
      maxRequests:Number(env.BRAG_EXPERIMENTAL_MAX_EMBEDDING_REQUESTS),maxCostUsd:Number(env.BRAG_EXPERIMENTAL_MAX_COST_USD),pricePerMillionInputUnits:Number(env.BRAG_EXPERIMENTAL_INPUT_PRICE_PER_MILLION),
      onCheckpoint:async value=>{const temporary=new URL('knowledge-embeddings.tmp',directory);await writeFile(temporary,JSON.stringify(value));await rename(temporary,file);}});
    if(!prepared.complete)throw new Error('Incomplete prepared generation');
    const embedder=createStrictEmbedder({corpusIdentity:release.corpusIdentity,apiKey:env.BRAG_EXPERIMENTAL_GEMINI_API_KEY});
    store=await connectExperimentalVectorStore({config,snapshot:release.snapshot,embedder});
    if(initialize)await store.initialize({allowSchemaCreation:true});
    await store.stage(prepared.rows);const readiness=await store.verifyGeneration();
    return {...plan,providerCalled:prepared.calls>0,databaseConnected:true,calls:prepared.calls,reservedCostUsd:prepared.reservedCostUsd,readiness,published:false};
  }finally{try{await store?.close();}finally{try{await lock.close();}finally{await unlink(lockUrl);}}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{console.log(JSON.stringify(await stageKnowledgeRelease({execute:process.argv.includes('--execute'),initialize:process.argv.includes('--initialize-disposable-schema')}),null,2));}
  catch{console.error('Knowledge embedding preparation blocked or failed. Verify dedicated authorization, isolated configuration, checkpoint integrity and explicit cost limits.');process.exitCode=1;}
}
