import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import pg from 'pg';
import {snapshot} from './helpers/experimentalFixtures.js';
import {validateExperimentalDatabaseConfig} from '../src/rag/experimentalVectorStore.js';
import {embeddingIdentity} from '../src/rag/experimentalEmbeddings.js';
import {createExperimentalRetriever} from '../src/rag/experimentalRetrieval.js';
import {assembleExperimentalContext,contextDiagnostics} from '../src/rag/contextAssembler.js';
import {recordChatInteraction,getInvestigationMessages} from '../src/db/investigationRepository.js';
import {loadKnowledgeRelease} from '../src/rag/knowledgeRelease.js';
import {createLocalAnswerEngine} from '../src/rag/localAnswerEngine.js';
if(process.env.BRAG_ISOLATED_SQL_AUTHORIZED!=='true'||!process.env.BRAG_TEST_PG_PASSWORD)throw new Error('Isolated test configuration required');
const config=validateExperimentalDatabaseConfig({authorizedNonProduction:true,connectionString:`postgresql://brag_ci:${encodeURIComponent(process.env.BRAG_TEST_PG_PASSWORD)}@127.0.0.1:55432/brag_experimental_ci`});
const pool=new pg.Pool({...config,max:4});pool.on('error',()=>{});
const database={transaction:async work=>{const client=await pool.connect();try{await client.query('BEGIN');const result=await work((text,values)=>client.query(text,values));await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}}};
const engine=await createExperimentalRetriever({snapshot});
const retrieval=await engine.retrieve('Why PostgreSQL pool timeout?',{lanes:{vector:false}});
const assembly=assembleExperimentalContext({snapshot,retrieval,query:'Why PostgreSQL pool timeout?',systemInstructions:'Fixture instructions'});
const response=requestId=>({answer:`Curated hypothesis only ${assembly.selectedContextUnits[0].label}`,metadata:{provider:'fixture',ragV2:{requestId,corpusIdentity:snapshot.corpusIdentity,embeddingIdentity:embeddingIdentity(snapshot.corpusIdentity)},retrieval:{status:'success'},contextAssembly:contextDiagnostics(assembly),finalContextCitationValidation:{valid:true,semanticSupportVerified:false}}});
test('real isolated transactional investigation persistence and ownership',async t=>{
  try{
    // Existing schema only, on disposable workflow DB; never a production migration.
    await pool.query(await readFile(new URL('../src/db/migrations/001_initial_schema.sql',import.meta.url),'utf8'));
    await pool.query("INSERT INTO users (id) VALUES ('fixture-alice'),('fixture-bob')");
    let saved;
    await t.test('production repository entry point round-trips citation identities, spans, hashes and statuses',async()=>{
      const start=performance.now();saved=await recordChatInteraction({userId:'fixture-alice',userMessage:'Pool investigation',assistantResult:response('request-first')},database);
      const history=await getInvestigationMessages(saved.investigationId,'fixture-alice',pool.query.bind(pool));
      const restored=history.find(m=>m.id===saved.messageId).metadata;
      assert.deepEqual(restored.contextAssembly.citationMap,assembly.citationMap);
      assert.equal(restored.ragV2.embeddingIdentity,embeddingIdentity(snapshot.corpusIdentity));
      assert.deepEqual(restored.contextAssembly.selectedContextUnits.map(u=>u.text),assembly.selectedContextUnits.map(u=>u.text));
      assert.equal(restored.finalContextCitationValidation.semanticSupportVerified,false);
      console.log(JSON.stringify({measurement:'persistence_and_hydration',milliseconds:performance.now()-start,realSQL:true,fixtureGeneration:true}));
      const samples=[];
      for(let i=0;i<5;i++){
        const started=performance.now();
        const turn=await recordChatInteraction({userId:'fixture-alice',userMessage:'Repeated persistence fixture',assistantResult:response(`measurement-${i}`)},database);
        await getInvestigationMessages(turn.investigationId,'fixture-alice',pool.query.bind(pool));samples.push(performance.now()-started);
      }
      console.log(JSON.stringify({measurement:'persistence_and_hydration_repeated',milliseconds:samples,realSQL:true,fixtureGeneration:true}));
    });
    await t.test('ownership blocks other users and unauthenticated reads/writes',async()=>{
      for(const userId of ['fixture-bob',null]){
        await assert.rejects(getInvestigationMessages(saved.investigationId,userId,pool.query.bind(pool)),e=>e.status===403);
        await assert.rejects(recordChatInteraction({investigationId:saved.investigationId,userId,userMessage:'denied',assistantResult:response('denied')},database),e=>e.status===403);
      }
    });
    await t.test('partial writes roll back and preserve existing history',async()=>{
      const before=await pool.query('SELECT COUNT(*)::int AS n FROM messages WHERE investigation_id=$1',[saved.investigationId]);
      const failing={transaction:work=>database.transaction(query=>work(async(text,values)=>{if(text.startsWith('INSERT INTO evidence'))throw new Error('fixture write interruption');return query(text,values);} ))};
      const result=response('failed');await recordChatInteraction({investigationId:saved.investigationId,userId:'fixture-alice',userMessage:'rollback',assistantResult:result},failing);
      assert.equal(result.metadata.persistence.reason,'transaction_rolled_back');
      assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM messages WHERE investigation_id=$1',[saved.investigationId])).rows[0].n,before.rows[0].n);
    });
    await t.test('overlapping turns stay request-scoped; history and redaction remain compatible',async()=>{
      await Promise.all(['parallel-one','parallel-two'].map(requestId=>recordChatInteraction({investigationId:saved.investigationId,userId:'fixture-alice',userMessage:'Bearer fixture-credential',assistantResult:response(requestId)},database)));
      await pool.query("INSERT INTO messages (investigation_id,role,content) VALUES ($1,'assistant','Historical response')",[saved.investigationId]);
      const history=await getInvestigationMessages(saved.investigationId,'fixture-alice',pool.query.bind(pool));
      assert.equal(history.find(m=>m.content==='Historical response').metadata,undefined);
      const turns=history.filter(m=>m.metadata?.ragV2);assert.equal(new Set(turns.map(m=>m.metadata.ragV2.requestId)).size,3);
      assert.ok(!JSON.stringify(history).includes('fixture-credential'));
      assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM usage_metadata WHERE investigation_id=$1',[saved.investigationId])).rows[0].n,3);
    });
    await t.test('local zero-provider answer persists release identity and never claims a vector generation',async()=>{
      const local=createLocalAnswerEngine(await loadKnowledgeRelease()).answer('What is RAG?');
      const turn=await recordChatInteraction({userId:'fixture-alice',userMessage:'Local fixture',assistantResult:local},database);
      const history=await getInvestigationMessages(turn.investigationId,'fixture-alice',pool.query.bind(pool));const restored=history.find(m=>m.id===turn.messageId).metadata;
      assert.equal(restored.responseSource,'local_knowledge');assert.equal(restored.localAnswer.releaseIdentity,local.metadata.localAnswer.releaseIdentity);
      assert.equal(restored.ragV2.embeddingIdentity,null);assert.deepEqual(restored.contextAssembly.citationMap,local.metadata.contextAssembly.citationMap);
      await assert.rejects(getInvestigationMessages(turn.investigationId,'fixture-bob',pool.query.bind(pool)),e=>e.status===403);
    });
  }finally{await pool.end();assert.equal(pool.totalCount,0);}
});
