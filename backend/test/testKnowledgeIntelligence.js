import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,cp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {loadKnowledgeRelease,prepareKnowledgeRelease,validateReleaseRecords,validateQuestionAnswers,reviewDuplicateKnowledge,releaseDirectory,assertKnowledgeRelease} from '../src/rag/knowledgeRelease.js';
import {sha256} from '../src/rag/retrievalSnapshot.js';
import {createLocalAnswerEngine} from '../src/rag/localAnswerEngine.js';
import {analyzeQuestion} from '../src/rag/questionAnalyzer.js';
import {runConfiguredAgent} from '../src/rag/configuredAgent.js';
import {createSnapshotLoader} from '../src/rag/retrievalSnapshot.js';
import {planKnowledgeEmbeddings,prepareExpandedEmbeddingRows} from '../src/rag/knowledgeEmbeddingPlan.js';
import {hydrateRagMessages,persistRagInteraction} from '../src/db/ragEvidencePersistence.js';
const release=await loadKnowledgeRelease(),engine=createLocalAnswerEngine(release);
const baseRecord=structuredClone(release.records.find(r=>r.id==='ki:javascript-typescript:const-binding'));
const baseAnswer=structuredClone(release.answers.find(a=>a.refs[0].parentRecordId===baseRecord.id));
const fixture=(records=[structuredClone(baseRecord)],answers=[structuredClone(baseAnswer)])=>prepareKnowledgeRelease({records,answers,sources:release.sources,legacy:{records:[],sourceFor:new Map()}});
const vector=()=>[1,...Array(767).fill(0)];

test('manifest loads 21 domains, owns immutable source data and preserves the original 88/120 baseline',async()=>{
  assert.equal(release.report.parentCount,268);assert.equal(release.report.newParents,180);assert.equal(release.report.answers,248);assert.equal(release.report.questionVariations,968);
  assert.equal(new Set(release.records.filter(r=>r.domain).map(r=>r.domain)).size,21);assert.equal(release.vectorGeneration,null);
  assert.equal((await createSnapshotLoader()()).chunks.length,120);assert.equal(release.snapshot.chunks.length,300);
  assert.throws(()=>{release.records[0].title='mutated';},TypeError);assert.throws(()=>assertKnowledgeRelease({...release}),/Validated/);
});
test('every expanded chunk cites its actual governed domain manifest file',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../src/data/knowledge-v2/manifest.json',import.meta.url),'utf8'));
  const paths=new Map(manifest.domains.map(d=>[d.id,`knowledge-v2/${d.path}`]));
  for(const record of release.records.filter(r=>r.domain))for(const chunk of release.snapshot.index.getChildren(record.id))assert.equal(chunk.source,paths.get(record.domain));
});
test('diagnostic field references validate source hashes and retain curated hypothesis citations',()=>{
  const record=release.records.find(r=>Array.isArray(r.symptoms)&&r.symptoms.length&&typeof r.symptoms[0]==='string');
  const text=record.symptoms[0],answer={...structuredClone(baseAnswer),id:'qa:diagnostic-fixture',question:'What are fixture diagnostic symptoms?',variations:['Describe fixture diagnostic symptoms'],topicAnchors:['fixture'],refs:[{parentRecordId:record.id,field:'symptoms',index:0,start:0,end:text.length,contentHash:sha256(text)}]};
  const sourceFor=new Map([[record.id,'fixture.json']]);
  const prepared=prepareKnowledgeRelease({records:[],answers:[answer],sources:release.sources,legacy:{records:[record],sourceFor}});
  const result=createLocalAnswerEngine(prepared).answer(answer.question);
  assert.equal(result.metadata.localAnswer.decision,'local_answer_accepted');assert.ok(result.answer.includes(text));assert.match(result.answer,/no repository defect has been observed/i);
  assert.equal(result.metadata.contextAssembly.selectedContextUnits[0].evidenceType,'diagnostic_hypothesis');
  const invalid=structuredClone(answer);invalid.refs[0].index=999;assert.throws(()=>validateQuestionAnswers([invalid],[record]),/Broken or stale/);
});
test('manifest rejects modified files, traversal and mismatched domain references',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'brag-release-test-'));
  try{
    await cp(releaseDirectory,directory,{recursive:true});const file=path.join(directory,'manifest.json'),manifest=JSON.parse(await readFile(file,'utf8'));
    manifest.domains[0].path='../escape.json';await writeFile(file,JSON.stringify(manifest));await assert.rejects(loadKnowledgeRelease({directory}),/manifest path/i);
    manifest.domains[0].path='domains/javascript-typescript.json';manifest.domains[0].sha256='0'.repeat(64);await writeFile(file,JSON.stringify(manifest));await assert.rejects(loadKnowledgeRelease({directory}),/hash mismatch/);
  }finally{assert.equal(path.dirname(path.resolve(directory)),path.resolve(tmpdir()));assert.ok(path.basename(directory).startsWith('brag-release-test-'));await rm(directory,{recursive:true,force:true});}
});
test('record validation rejects duplicate IDs, missing provenance, malformed dates and unsafe content',()=>{
  assert.throws(()=>fixture([baseRecord,baseRecord]),/Duplicate/);
  for(const change of [{sourceReferences:[]},{lastVerifiedAt:'2026-02-30'},{knowledgeType:'invented'},{content:'<script>bad</script>'}])assert.throws(()=>validateReleaseRecords([{...baseRecord,...change}],release.sources));
  const refs=structuredClone(baseRecord.sourceReferences);refs[0].reviewId='missing';assert.throws(()=>validateReleaseRecords([{...baseRecord,sourceReferences:refs}],release.sources),/source/);
});
test('exact and near duplicate checks include cross-domain pairs and retain exhaustive Jaccard coverage',()=>{
  const rows=[{id:'a',content:'alpha beta gamma delta'},{id:'b',domain:'other',content:'alpha beta gamma delta'},{id:'c',content:'alpha beta gamma theta'},{id:'d',content:'unrelated terms only'}];
  const report=reviewDuplicateKnowledge(rows,{threshold:.5});assert.deepEqual(report.exact,[['a','b']]);
  assert.ok(report.near.some(p=>p.ids.includes('a')&&p.ids.includes('c')));
  assert.equal(report.near.length,3);assert.ok(report.comparisons<report.totalPairs);
});
test('QA governance rejects orphan parents, stale source hashes, broken relations and duplicate variations',()=>{
  for(const mutate of [a=>a.refs[0].parentRecordId='missing',a=>a.refs[0].contentHash='0'.repeat(64),a=>a.refs[0].end=999999,a=>a.relatedQuestions=['missing'],a=>a.variations[0]=a.question]){
    const answer=structuredClone(baseAnswer);mutate(answer);assert.throws(()=>validateQuestionAnswers([answer],[baseRecord]));
  }
});
test('content and QA-only changes independently invalidate local release identity and cached answers',()=>{
  const first=fixture(),changedAnswer=structuredClone(baseAnswer);changedAnswer.answerVersion++;
  const qaOnly=fixture([baseRecord],[changedAnswer]);assert.equal(first.corpusIdentity,qaOnly.corpusIdentity);assert.notEqual(first.releaseIdentity,qaOnly.releaseIdentity);
  const record=structuredClone(baseRecord);record.content+=' Fixture qualification.';const answer=structuredClone(baseAnswer);answer.refs[0].end=record.content.length;answer.refs[0].contentHash=sha256(record.content);
  const content=fixture([record],[answer]);assert.notEqual(first.corpusIdentity,content.corpusIdentity);
  const a=createLocalAnswerEngine(first,{cacheSize:1}),b=createLocalAnswerEngine(content,{cacheSize:1});a.answer(baseAnswer.question);assert.equal(a.answer(baseAnswer.question).metadata.localAnswer.cacheHit,true);
  assert.equal(b.answer(baseAnswer.question).metadata.localAnswer.cacheHit,false);
});
test('canonical, normalized, reviewed paraphrase and technical identifier matching preserve source attribution',()=>{
  for(const query of ['What is a const binding?','  WHAT IS A CONST BINDING?  ','What does const protect in JavaScript?','Why does PostgreSQL return SQLSTATE 40001?']){
    const result=engine.answer(query);assert.equal(result.metadata.localAnswer.decision,'local_answer_accepted',query);assert.equal(result.metadata.contextCitationValidation.valid,true);
    assert.ok(result.metadata.contextAssembly.selectedContextUnits.every(u=>u.evidenceType==='curated_general'));
  }
  assert.ok(analyzeQuestion('Why SQLSTATE 40P01 in jwt.verify?').identifiers.includes('40p01'));
});
test('intent recognizes definitions, API concepts, comparisons, configuration, implementation and troubleshooting',()=>{
  for(const [query,intent]of [['What is a Docker multi-stage build?','definition'],['How does stream.pipeline handle errors?','concept'],['Compare HTTP PUT versus POST','comparison'],['Configure Redis expiry','configuration'],['How do I release a client?','implementation'],['Why does a pipe write fail?','troubleshooting']])assert.equal(analyzeQuestion(query).intent,intent);
});
test('sufficiency refuses partial multi-question coverage, unknown versions, current information and private-repo diagnosis',()=>{
  for(const [query,status]of [['What is a const binding and how do volcanoes erupt?','synthesis_required'],['How does PostgreSQL 42 isolation work?','current_information_required'],['What is the latest Node.js version?','current_information_required'],['Investigate my repository database timeout','external_evidence_required'],['What about that approach?','ambiguous_question'],['Explain medieval Latin poetry','insufficient_local_knowledge']])assert.equal(engine.answer(query).metadata.localAnswer.decision,status,query);
});
test('natural explanatory question forms do not become false ambiguity or troubleshooting',()=>{
  for(const query of ['When should Node worker threads be used?','How are Node EventEmitter listeners executed?','When is a PostgreSQL B-tree index useful?','Why can a Node timer run later than its delay?'])assert.equal(engine.answer(query).metadata.localAnswer.decision,'local_answer_accepted',query);
  assert.equal(analyzeQuestion('Why does a pipe write fail?').intent,'troubleshooting');
  assert.equal(engine.answer('Why is my repository failing?').metadata.localAnswer.decision,'external_evidence_required');
  assert.notEqual(engine.answer('Can Node worker threads guarantee exactly once payments?').metadata.localAnswer.decision,'local_answer_accepted');
});
test('governed diagnostics preserve actual source spans and explicitly avoid observed-root-cause claims',()=>{
  for(const query of ['Why does EADDRINUSE happen?','Why does SQLSTATE 40P01 occur?','Why does a token expired error happen?']){
    const result=engine.answer(query);assert.equal(result.metadata.localAnswer.decision,'local_answer_accepted',query);assert.match(result.answer,/no repository defect has been observed/i);assert.ok(result.metadata.contextAssembly.selectedContextUnits.length>=3);assert.equal(result.metadata.localAnswer.zeroExternalCalls,true);
    for(const unit of result.metadata.contextAssembly.selectedContextUnits){assert.equal(unit.evidenceType,'diagnostic_hypothesis');const chunk=release.snapshot.getChunk(unit.id);assert.equal(unit.text,unit.spans.map(s=>chunk.chunk_text.slice(s.start,s.end)).join('\n'));}
  }
});
test('bounded composition requires all independently supported facets and remaps citations',()=>{
  const r=engine.answer('What is a const binding and what is RAG?');
  assert.equal(r.metadata.localAnswer.decision,'local_answer_accepted');assert.equal(r.metadata.localAnswer.facetCount,2);
  assert.equal(r.metadata.localAnswer.answerIds.length,2);assert.equal(Object.keys(r.metadata.contextAssembly.citationMap).length,2);assert.match(r.answer,/Part 2/);
  assert.notEqual(engine.answer('What is RAG and how do volcanoes erupt?').metadata.localAnswer.decision,'local_answer_accepted');
});
test('all 44 diagnostic parents have reconstructable governed answer references',()=>{
  const diagnostic=release.records.filter(r=>Array.isArray(r.symptoms));assert.equal(diagnostic.length,44);
  for(const record of diagnostic){const a=release.answers.find(a=>a.id==='qa:diagnostic:'+record.id);assert.ok(a,record.id);
    // Query the governed entry directly; intent/technology may still abstain.
    for(const ref of a.refs){const parent=release.getRecord(ref.parentRecordId);const value=ref.index===undefined?parent[ref.field]:parent[ref.field][ref.index];assert.ok(release.snapshot.index.getChildren(parent.id).some(c=>c.chunk_text.includes(value.slice(ref.start,ref.end))),record.id);}
  }
});
test('all diagnostic QA questions return only curated hypotheses with validated citations',()=>{
  for(const a of release.answers.filter(a=>a.id.startsWith('qa:diagnostic:'))){
    const result=engine.answer(a.question);assert.equal(result.metadata.localAnswer.decision,'local_answer_accepted',a.id);
    assert.equal(result.metadata.contextCitationValidation.valid,true,a.id);
    assert.match(result.answer,/no repository defect has been observed/i,a.id);
  }
});
test('source-backed concepts require their annotated facets and preserve version boundaries',()=>{
  assert.equal(engine.answer('What is PostgreSQL connection pooling?').metadata.localAnswer.decision,'local_answer_accepted');
  assert.equal(engine.answer('What is PostgreSQL connection pooling in PostgreSQL 99?').metadata.localAnswer.decision,'current_information_required');
  assert.equal(engine.answer('Give a code example for Node worker messages').metadata.localAnswer.decision,'local_answer_accepted');
  assert.notEqual(engine.answer('Give a code example for PostgreSQL connection pooling').metadata.localAnswer.decision,'local_answer_accepted');
  const invalid=structuredClone(release.answers.find(a=>a.facetRefs));invalid.facetRefs={example:[999]};
  assert.throws(()=>validateQuestionAnswers([invalid],release.records),/Invalid facet source references/);
});
test('follow-up context is request-local and never supplies private repository facts',()=>{
  const cache=createLocalAnswerEngine(release,{cacheSize:4});
  assert.equal(cache.answer('How does that work?').metadata.localAnswer.decision,'ambiguous_question');
  const r=cache.answer('How does that work?',{history:[{role:'user',content:'What is a JavaScript closure?'}]});
  assert.equal(r.metadata.localAnswer.decision,'local_answer_accepted');
  assert.equal(cache.answer('How does that work?',{history:[{role:'user',content:'Inspect my repository'}]}).metadata.localAnswer.decision,'ambiguous_question');
});
test('explicit filters do not silently broaden, including cached queries and unknown applicability',()=>{
  const cached=createLocalAnswerEngine(release,{cacheSize:2});cached.answer(baseAnswer.question);
  assert.equal(cached.answer(baseAnswer.question,{filters:{technology:'PostgreSQL'}}).metadata.localAnswer.decision,'insufficient_local_knowledge');
  assert.equal(cached.answer(baseAnswer.question,{filters:{sectionType:'fix-search'}}).metadata.contextFound,false);
  assert.equal(cached.answer(baseAnswer.question,{filters:{source:'missing.json'}}).metadata.contextFound,false);
  assert.equal(cached.answer(baseAnswer.question,{filters:{technology:'javascript'},filterOptions:{mode:'normalized'}}).metadata.contextFound,true);
});
test('conflicting canonical answers cause abstention rather than score-based selection',()=>{
  const other={...structuredClone(baseRecord),id:'fixture:conflict',content:'A deliberately conflicting fixture statement.'},answer=structuredClone(baseAnswer);
  answer.id='qa:conflict';answer.refs=[{parentRecordId:other.id,field:'content',start:0,end:other.content.length,contentHash:sha256(other.content)}];
  const result=createLocalAnswerEngine(fixture([baseRecord,other],[baseAnswer,answer])).answer(baseAnswer.question);assert.equal(result.metadata.localAnswer.decision,'conflicting_knowledge');
});
test('detailed and code requests are not filled using unsupported templates',()=>{
  assert.equal(engine.answer('Give a detailed explanation of a const binding').metadata.localAnswer.decision,'synthesis_required');
  assert.notEqual(engine.answer('Give a code example for a const binding').metadata.localAnswer.decision,'local_answer_accepted');
});
test('selected source spans reconstruct every included answer unit and remain request-local under concurrency',async()=>{
  const results=await Promise.all(Array.from({length:12},()=>Promise.resolve().then(()=>engine.answer(baseAnswer.question))));
  assert.equal(new Set(results.map(r=>r.metadata.ragV2.requestId)).size,12);
  for(const result of results){const assembly=result.metadata.contextAssembly;assert.deepEqual(Object.keys(assembly.citationMap),['[R1]']);
    for(const unit of assembly.selectedContextUnits){const chunk=release.snapshot.getChunk(unit.id);assert.equal(unit.text,unit.spans.map(s=>chunk.chunk_text.slice(s.start,s.end)).join('\n'));assert.equal(unit.provenance.knowledgeReleaseIdentity,release.releaseIdentity);}
  }
});
test('accepted local request runs before provider imports, vector runtime capture and MCP discovery',()=>{
  const backend=fileURLToPath(new URL('../',import.meta.url));const output=execFileSync(process.execPath,['--import','./test/offlineGuard.js','./test/helpers/localOnlySmoke.js'],{cwd:backend,encoding:'utf8',timeout:15000});
  assert.equal(JSON.parse(output.trim()).accepted,true);
});
test('server authorization cannot be supplied by request options, and local cancellation propagates',async()=>{
  await assert.rejects(runConfiguredAgent(baseAnswer.question,{localAuthorized:true},{localEnabled:true,localAuthorized:false,localEngine:engine}),/not authorized/);
  const controller=new AbortController();controller.abort();await assert.rejects(runConfiguredAgent(baseAnswer.question,{signal:controller.signal},{localEnabled:true,localAuthorized:true,localEngine:engine}),/cancelled/);
});
test('rejected local requests do not discover MCP merely because local knowledge is missing',async()=>{
  const result=await runConfiguredAgent('What is a mango cheesecake?',{}, {localEnabled:true,localAuthorized:true,localEngine:engine,registry:{getToolsForMode:()=>assert.fail()},generate:()=>assert.fail()});
  assert.equal(result.metadata.responseSource,'local_abstention');assert.equal(result.metadata.localAnswer.externalCalls.mcpDiscovery,0);
});
test('diagnostics contain bounded aggregate counters rather than raw private questions or history',()=>{
  const e=createLocalAnswerEngine(release,{cacheSize:1});e.answer('Investigate my repository private-fixture-marker',{history:[{role:'user',content:'private-history-marker'}]});
  assert.ok(!JSON.stringify(e.diagnostics()).includes('private-fixture-marker'));assert.ok(!JSON.stringify(e.diagnostics()).includes('private-history-marker'));
  e.answer(baseAnswer.question);e.answer('What is RAG?');assert.equal(e.diagnostics().cacheEntries,1);
});
test('local metadata uses the actual V2 persistence projection and historical hydration stays compatible',async()=>{
  const result=engine.answer('What is RAG?'),evidence=[];
  await persistRagInteraction({userId:'fixture-owner',userMessage:'Fixture query',assistantResult:result},{transaction:async work=>work(async(text,values)=>{
    if(text.startsWith('INSERT INTO investigations'))return {rows:[{id:'fixture-investigation'}]};
    if(text.startsWith('INSERT INTO messages')&&text.includes('RETURNING'))return {rows:[{id:'fixture-message'}]};
    if(text.startsWith('INSERT INTO evidence'))evidence.push({source:values[1],content:values[2],metadata:JSON.parse(values[3])});return {rows:[]};
  })});
  const messages=hydrateRagMessages([{id:'fixture-message',content:result.answer},{id:'historical',content:'Old response'}],evidence);
  assert.equal(messages[0].metadata.responseSource,'local_knowledge');assert.equal(messages[0].metadata.localAnswer.releaseIdentity,release.releaseIdentity);assert.equal(messages[0].metadata.ragV2.embeddingIdentity,null);assert.equal(messages[1].metadata,undefined);
});
test('embedding dry-run reports added chunks without connecting or invoking a provider',async()=>{
  const old=await createSnapshotLoader()(),plan=planKnowledgeEmbeddings(release,{previousManifest:old.manifest});
  assert.equal(plan.requestsWithoutRetries,300);assert.equal(plan.changes.added.length,180);assert.equal(plan.changes.unchanged.length,120);assert.equal(plan.providerCalled,false);assert.equal(plan.databaseConnected,false);
});
test('resumable embeddings require explicit budgets and associate cache with exact text and full request specification',async()=>{
  const small=fixture(),cache={};let requests=0,checkpoints=0;
  await assert.rejects(prepareExpandedEmbeddingRows(small,{requestEmbedding:()=>assert.fail()}),/authorization/);
  const args={authorizedNonProduction:true,cache,maxRequests:1,maxCostUsd:1,pricePerMillionInputUnits:1,requestEmbedding:async()=>{requests++;return {embedding:{values:vector()}};},onCheckpoint:async()=>{checkpoints++;}};
  const first=await prepareExpandedEmbeddingRows(small,args),second=await prepareExpandedEmbeddingRows(small,args);
  assert.equal(first.complete,true);assert.equal(second.calls,0);assert.equal(requests,1);assert.equal(checkpoints,1);
  const key=Object.keys(cache)[0];cache[key].specHash='wrong';assert.throws(()=>planKnowledgeEmbeddings(small,{cache}),/Incompatible/);
});

test('embedding hard request budget preserves completed checkpoints for a later resume',async()=>{
  const records=release.records.filter(r=>r.id.startsWith('ki:javascript-typescript:')).slice(0,2);
  const answers=release.answers.filter(a=>records.some(r=>r.id===a.refs[0].parentRecordId));
  const small=fixture(records,answers),cache={};let calls=0;
  const args={authorizedNonProduction:true,cache,maxRequests:1,maxCostUsd:1,pricePerMillionInputUnits:1,requestEmbedding:async()=>{calls++;return {embedding:{values:vector()}};}};
  await assert.rejects(prepareExpandedEmbeddingRows(small,args),/embedding_budget_exhausted/);
  assert.equal(Object.keys(cache).length,1);assert.equal(calls,1);
  const resumed=await prepareExpandedEmbeddingRows(small,args);assert.equal(resumed.complete,true);assert.equal(resumed.calls,1);assert.equal(calls,2);
});

test('repository escalation fails closed without a server-authorized repository identity',async()=>{
  const {escalateLocalAnswer}=await import('../src/rag/localEscalation.js');
  const local=engine.answer('Investigate my repository database timeout');
  const result=await escalateLocalAnswer('Investigate my repository database timeout',local,engine,{},
    {repositoryIdentity:'',registry:{getToolsForMode:()=>assert.fail()},generate:()=>assert.fail()});
  assert.equal(result.metadata.localAnswer.reason,'authorized_repository_identity_required');
});

test('authorized general knowledge miss never discovers MCP',async()=>{
  let calls=0;
  const result=await runConfiguredAgent('What is a mango cheesecake?',{}, {localEnabled:true,localAuthorized:true,escalationEnabled:true,localEngine:engine,
    registry:{getToolsForMode:()=>assert.fail('MCP discovery is forbidden')},generate:async()=>{calls++;return {text:'No governed answer available.',provider:'fixture'};}});
  assert.equal(calls,1);assert.equal(result.metadata.localAnswer.escalated,true);assert.equal(result.metadata.localAnswer.zeroExternalCalls,false);
});

test('authorized synthesis exposes no tools and current documentation excludes static knowledge',async()=>{
  const {escalateLocalAnswer}=await import('../src/rag/localEscalation.js');
  for(const query of ['Give a detailed explanation of a const binding','What is the latest Node.js version?']){
    const local=engine.answer(query),isDocs=query.includes('latest');let generated=0;
    const result=await escalateLocalAnswer(query,local,engine,{}, {
      registry:{getToolsForMode:async()=>({tools:[],providers:[]}),callTool:()=>assert.fail()},
      generate:async input=>{generated++;const prepared=await input.prepareForProvider({name:'gemini',spec:{model:'gemini-3.8-flash'}});
        assert.equal(prepared.tools?.length||0,0);
        if(isDocs)assert.ok(!JSON.stringify(prepared.messages).includes('const prevents reassignment'));
        return {text:'Insufficient verified evidence for a current factual answer.',provider:'fixture'};}
    });
    assert.ok(generated>0);assert.equal(result.metadata.localAnswer.escalated,true);assert.equal(result.metadata.localAnswer.zeroExternalCalls,false);
    assert.equal(result.metadata.ragV2.embeddingIdentity,null);
  }
});
