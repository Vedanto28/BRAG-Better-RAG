import {createSnapshotLoader} from './retrievalSnapshot.js';
import {createStrictEmbedder} from './experimentalEmbeddings.js';
import {connectExperimentalVectorStore} from './experimentalVectorStore.js';
import {createExperimentalRetriever} from './experimentalRetrieval.js';
import {ragRuntime} from './ragRuntime.js';
// Publication only. Never creates a schema, embeds corpus rows, stages or deletes data.
export async function initializeConfiguredRagV2(){
  if((process.env.BRAG_RETRIEVAL_MODE||'legacy')==='legacy')return;
  if(process.env.BRAG_RAG_V2_AUTHORIZED!=='true')throw new Error('RAG 2.0 publication not authorized');
  const connectionString=process.env.BRAG_EXPERIMENTAL_DATABASE_URL,apiKey=process.env.BRAG_EXPERIMENTAL_GEMINI_API_KEY;
  if(!connectionString||!apiKey||!process.env.BRAG_REPOSITORY_ID)throw new Error('Dedicated RAG 2.0 configuration missing');
  const snapshot=await createSnapshotLoader()(),embedder=createStrictEmbedder({corpusIdentity:snapshot.corpusIdentity,apiKey});
  const vectorStore=await connectExperimentalVectorStore({config:{authorizedNonProduction:true,connectionString},snapshot,embedder});
  try{
    const retriever=await createExperimentalRetriever({snapshot,vectorStore});
    await ragRuntime.publish({snapshot,vectorStore,retriever,repositoryIdentity:process.env.BRAG_REPOSITORY_ID,contextOptions:{selection:{expansion:true}}});
  }catch(error){await vectorStore.close();throw error;}
}
