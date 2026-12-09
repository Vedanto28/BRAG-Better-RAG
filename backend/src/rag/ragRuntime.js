import {AsyncLocalStorage} from 'node:async_hooks';
import {assertRetrievalSnapshot,deepFreeze} from './retrievalSnapshot.js';
import {embeddingIdentity} from './experimentalEmbeddings.js';
const requestScope=new AsyncLocalStorage();
export function createRagRuntime(){
  let ready=null,revision=0;
  return Object.freeze({
    async publish(bundle){
      const ticket=++revision;
      assertRetrievalSnapshot(bundle.snapshot);
      if(bundle.retriever?.corpusIdentity!==bundle.snapshot.corpusIdentity||bundle.vectorStore?.corpusIdentity!==bundle.snapshot.corpusIdentity||
        bundle.vectorStore.embeddingIdentity!==embeddingIdentity(bundle.snapshot.corpusIdentity)||!/^[-\w.]+\/[-\w.]+$/.test(bundle.repositoryIdentity||''))throw new Error('invalid_rag_bundle');
      const verified=await bundle.vectorStore.verifyGeneration();
      if(verified.ready!==true||verified.count!==bundle.snapshot.chunks.length||verified.generationId!==bundle.vectorStore.embeddingIdentity)throw new Error('incomplete_published_generation');
      if(ticket!==revision)throw new Error('publication_superseded');
      const config=deepFreeze(structuredClone({budgetPolicies:bundle.budgetPolicies||{},contextOptions:bundle.contextOptions||{}}));
      ready=Object.freeze({...bundle,...config,id:embeddingIdentity(bundle.snapshot.corpusIdentity)});return ready.id;
    },
    rollback(){revision++;ready=null;}, // Existing captured requests keep their complete immutable bundle.
    capture(mode='legacy'){
      if(!['legacy','v2','shadow'].includes(mode))throw new Error('invalid_retrieval_mode');
      if(mode!=='legacy'&&!ready)throw Object.assign(new Error('RAG 2.0 generation is not published'),{status:503});
      return Object.freeze({mode,bundle:mode==='legacy'?null:ready});
    },
    run(lease,work){return requestScope.run(lease,work);}
  });
}
export const ragRuntime=createRagRuntime();
export const currentRagRequest=()=>requestScope.getStore();
