// Manual, dedicated non-production verification only. Intentionally no dotenv or
// legacy connector: ordinary DATABASE_URL / provider credentials are never read.
import {writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {createSnapshotLoader} from './retrievalSnapshot.js';
import {createStrictEmbedder,prepareEmbeddingRows} from './experimentalEmbeddings.js';
import {connectExperimentalVectorStore,validateExperimentalDatabaseConfig} from './experimentalVectorStore.js';
import {createExperimentalRetriever} from './experimentalRetrieval.js';
import {retrieveKeywordContext} from '../services/keywordRagService.js';
import {assembleExperimentalContext} from './contextAssembler.js';
import {createRagRuntime} from './ragRuntime.js';
import {runConfiguredAgent} from './configuredAgent.js';
import {generateResponse} from '../providers/providerInterface.js';
import * as geminiProvider from '../providers/geminiProvider.js';
import {resolveProviderBudget} from '../providers/providerBudget.js';
import {evaluateRanking,summarizeEvaluation,summarizeTimes} from './retrievalEvaluation.js';
import {readFile} from 'node:fs/promises';

export async function verifyLiveIntegration({env=process.env,initialize=false,generation=false}={}){
  if(env.BRAG_EXPERIMENTAL_LIVE_AUTHORIZED!=='true')throw new Error('Dedicated live authorization required');
  const apiKey=env.BRAG_EXPERIMENTAL_GEMINI_API_KEY,connectionString=env.BRAG_EXPERIMENTAL_DATABASE_URL;
  if(!apiKey||!connectionString)throw new Error('Dedicated experimental Gemini and database variables required');
  const config={authorizedNonProduction:true,connectionString};validateExperimentalDatabaseConfig(config);
  const snapshot=await createSnapshotLoader()(),embeddingTimes=[];
  const embedder=createStrictEmbedder({corpusIdentity:snapshot.corpusIdentity,apiKey,timeoutMs:15000,maxRetries:2});
  const timedEmbedder=Object.freeze({...embedder,embed:async(...args)=>{const start=performance.now();try{return await embedder.embed(...args);}finally{embeddingTimes.push(performance.now()-start);}}});
  const store=await connectExperimentalVectorStore({config,snapshot,embedder:timedEmbedder});
  try{
    if(initialize)await store.initialize({allowSchemaCreation:true}); // Explicit disposable DB only; pgvector pre-provisioned by operator.
    const rows=await prepareEmbeddingRows(snapshot,timedEmbedder); // All vectors validated before staging begins.
    await store.stage(rows);const verified=await store.verifyGeneration();
    const engine=await createExperimentalRetriever({snapshot,vectorStore:store,config:{finalResults:5,laneTimeoutMs:10000,queryTimeoutMs:10000}});
    const dataset=JSON.parse(await readFile(new URL('../../test/fixtures/finalRelevance.json',import.meta.url)));
    const configurations=[
      {id:'A-legacy',depth:3,run:retrieveKeywordContext},
      {id:'B-BM25',depth:5,run:q=>engine.retrieve(q,{lanes:{vector:false},rerank:false,diversity:false})},
      {id:'C-real-vector',depth:5,run:q=>engine.retrieve(q,{lanes:{lexical:false},rerank:false,diversity:false})},
      {id:'D-real-hybrid-RRF',depth:5,run:q=>engine.retrieve(q,{rerank:false,diversity:false})},
      {id:'E-real-hybrid-reranked',depth:5,run:q=>engine.retrieve(q)},
      {id:'F-real-hybrid-context',depth:5,context:true,run:q=>engine.retrieve(q)}
    ];
    const results=[];
    for(const config of configurations){
      const queries=[];
      for(const raw of dataset.fixtures){
        const f={...raw,relevantParentIds:raw.relevantParentIds||[raw.parent]},start=performance.now(),retrieval=await config.run(f.query);
        const assembly=config.context?assembleExperimentalContext({snapshot,retrieval,query:f.query,selection:{expansion:true}}):null;
        const chunks=assembly?assembly.selectedContextUnits.map(u=>snapshot.getChunk(u.id)):retrieval.chunks;
        queries.push({id:f.id,split:f.split,query:f.query,status:retrieval.status,fallbackReason:retrieval.fallbackReason,latencyMs:performance.now()-start,
          rankings:chunks.map(c=>({id:c.id,parentRecordId:c.metadata.parentRecordId||c.metadata.id})),telemetry:retrieval.telemetry,
          metrics:evaluateRanking(f,chunks,{requestedDepth:config.depth}),contextStatus:assembly?.contextStatus});
      }
      results.push({id:config.id,queries,summary:summarizeEvaluation(queries),latency:summarizeTimes(queries.map(q=>q.latencyMs))});
    }
    const answers=[];
    if(generation){
      if(env.BRAG_EXPERIMENTAL_GENERATION_AUTHORIZED!=='true')throw new Error('Separate generation authorization required');
      const model=env.BRAG_EXPERIMENTAL_GENERATION_MODEL||env.GEMINI_MODEL||'gemini-3.8-flash';
      const candidate={name:'gemini',source:'dedicated-non-production',apiKey,spec:{model,module:geminiProvider}};
      resolveProviderBudget(candidate); // Unknown model fails closed before provider call.
      const runtime=createRagRuntime();await runtime.publish({snapshot,vectorStore:store,retriever:engine,repositoryIdentity:'fixture/live-verification'});
      const generate=input=>generateResponse({...input,executionChainOverride:[candidate]});
      const registry={getToolsForMode:async()=>({tools:[]}),callTool:async()=>{throw new Error('Live MCP is not authorized by this harness');}};
      for(const query of ['What are embeddings?','Why PostgreSQL pool timeout?']){
        const start=performance.now(),response=await runConfiguredAgent(query,{}, {mode:'v2',runtime,registry,generate});
        answers.push({query,latencyMs:performance.now()-start,answer:response.answer,metadata:response.metadata,humanClaimSupportReview:'pending'});
      }
    }
    return {version:'phase3e-live-integration-v1',corpusIdentity:snapshot.corpusIdentity,embeddingIdentity:embedder.compatibilityIdentity,
      embeddingSpec:embedder.spec,verified,embeddingLatency:summarizeTimes(embeddingTimes),results,answers,
      independentHumanReview:false,limitations:['Target labels incomplete; no exhaustive precision/recall claim.','No live MCP investigation in this harness.','Actual generated answers require separate human claim-support review.'],productionConnections:false};
  }finally{await store.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const report=await verifyLiveIntegration({initialize:process.argv.includes('--initialize-disposable-schema'),generation:process.argv.includes('--generation')});
    await writeFile(new URL('../../../docs/rag-2.0/phase-3e-live-verification.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
    console.log('Dedicated live verification completed; review the generated artifact before committing.');
  }catch{console.error('Dedicated live verification unavailable or failed. No credentials or upstream exception details are printed. Check authorized variables and isolated service readiness.');process.exitCode=1;}
}
