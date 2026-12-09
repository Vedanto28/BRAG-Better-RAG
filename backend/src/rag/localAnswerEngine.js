import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {assertKnowledgeRelease,createKnowledgeReleaseLoader,normalizeQuestion} from './knowledgeRelease.js';
import {buildQuestionAnswerIndex} from './questionAnswerIndex.js';
import {analyzeQuestion} from './questionAnalyzer.js';
import {decideAnswerSufficiency} from './answerSufficiency.js';
import {renderLocalAnswer,renderLocalEscalation} from './answerRenderer.js';
import {sha256,deepFreeze} from './retrievalSnapshot.js';
import {checkContextCitations} from './contextCitations.js';
import {filterExperimentalChunks} from './metadataFilters.js';
import {answerSourceText} from './answerSource.js';
export function createLocalAnswerEngine(release,{cacheSize=0}={}){
  assertKnowledgeRelease(release);if(!Number.isInteger(cacheSize)||cacheSize<0||cacheSize>512)throw new Error('Invalid local cache bound');
  const index=buildQuestionAnswerIndex(release),cache=new Map(),counters=new Map();
  const recordCounter=(decision,domain='unknown')=>{const key=`${domain}:${decision}`;counters.set(key,(counters.get(key)||0)+1);};
  return Object.freeze({release,index,
    answer(query,{history=[],filters={},filterOptions={},signal}={}){
      const start=performance.now();if(signal?.aborted)throw new Error('request_cancelled');
      const analysis=analyzeQuestion(query,{history}),key=sha256({question:normalizeQuestion(query),intent:analysis.intent,release:release.releaseIdentity,filters,filterOptions,detail:analysis.detail,code:analysis.codeRequired});
      let cached=cache.get(key),candidates,decision;
      if(cached&&!analysis.historyDependent&&!analysis.repositoryEvidence&&!analysis.currentInformation){decision=cached.decision;candidates=cached.candidates;}
      else{candidates=analysis.valid?index.search(query,{filters,filterOptions,refKind:analysis.codeRequired?'codeRefs':analysis.detail==='detailed'?'detailedRefs':'refs'}):[];decision=decideAnswerSufficiency(analysis,candidates,release);}
      const chosen=release.answers.find(a=>a.id===decision.answerIds[0]),units=[],citationMap={};
      if(chosen){
        const refs=analysis.codeRequired?chosen.codeRefs:analysis.detail==='detailed'?chosen.detailedRefs:chosen.refs;
        const eligibleIds=new Set(filterExperimentalChunks(release.snapshot.chunks,filters,filterOptions).matches.map(c=>c.id));
        for(const ref of refs){const parent=release.getRecord(ref.parentRecordId),text=answerSourceText(parent,ref).slice(ref.start,ref.end),chunk=release.snapshot.index.getChildren(parent.id).find(c=>eligibleIds.has(c.id)&&c.chunk_text.includes(text));
          if(!chunk)throw new Error('Answer span is not reconstructable from the pinned corpus');
          const offset=chunk.chunk_text.indexOf(text),label=`[R${units.length+1}]`,provenance={chunkId:chunk.id,parentRecordId:parent.id,corpusIdentity:release.corpusIdentity,knowledgeReleaseIdentity:release.releaseIdentity,answerId:chosen.id,answerVersion:chosen.answerVersion,sectionType:chunk.metadata.sectionType,sourceFile:chunk.source,sourceReferences:parent.sourceReferences,contentHash:chunk.metadata.contentHash,metadataHash:chunk.metadata.metadataHash,retainedSourceSpans:[{start:offset,end:offset+text.length}],origin:'local_answer'};
          units.push({id:chunk.id,label,text,source:chunk.source,title:parent.title,evidenceType:chunk.metadata.recordType==='diagnostic'?'diagnostic_hypothesis':'curated_general',provenance,spans:provenance.retainedSourceSpans});citationMap[label]=provenance;
        }
        if(cacheSize&&!cached){if(cache.size>=cacheSize)cache.delete(cache.keys().next().value);cache.set(key,deepFreeze({decision:structuredClone(decision),candidates}));}
      }
      recordCounter(decision.status,chosen?release.getRecord(chosen.refs[0].parentRecordId).domain:'unknown');
      const answer=chosen?renderLocalAnswer(chosen,units,analysis):renderLocalEscalation(decision),validation=checkContextCitations(answer,citationMap);
      if(!validation.valid)throw new Error('Local citation mapping invalid');
      return {answer,metadata:{provider:'local',model:'governed-extractive-qa-v1',responseSource:chosen?'local_knowledge':'local_abstention',contextFound:Boolean(chosen),
        localAnswer:{decision:decision.status,reason:decision.reason,answerIds:decision.answerIds,releaseIdentity:release.releaseIdentity,answerVersion:chosen?.answerVersion||null,intent:analysis.intent,cacheHit:Boolean(cached),latencyMs:performance.now()-start,zeroExternalCalls:true,
          externalCalls:{generation:0,embedding:0,mcpDiscovery:0,mcpExecution:0,externalDocumentation:0}},
        ragV2:{requestId:randomUUID(),responseMode:'local',corpusIdentity:release.corpusIdentity,knowledgeReleaseIdentity:release.releaseIdentity,embeddingIdentity:null},
        retrieval:{method:'local_qa',status:chosen?'success':'empty',fallbackReason:chosen?null:decision.reason,vectorMatchesCount:0,keywordMatchesCount:candidates.length,chunkIds:units.map(u=>u.id)},
        contextAssembly:{selectedContextUnits:units,citationMap,corpusIdentity:release.corpusIdentity,contextStatus:chosen?'accepted':'no_relevant_knowledge',relevanceStatus:chosen?'governed_answer':'insufficient_answer',retrievalStatus:chosen?'success':'empty',contextFound:Boolean(chosen),knowledgeContextFound:Boolean(chosen)},
        contextCitationValidation:validation,finalContextCitationValidation:validation,toolsUsed:[],toolCallsUsed:0,usage:{prompt_tokens:0,completion_tokens:0}}};
    },
    diagnostics:()=>({releaseIdentity:release.releaseIdentity,cacheEntries:cache.size,aggregateCounters:Object.fromEntries(counters)})
  });
}
const load=createKnowledgeReleaseLoader();let prepared;
export function getConfiguredLocalEngine(){
  if(!prepared)prepared=load().then(release=>{
    if(process.env.BRAG_LOCAL_RELEASE_IDENTITY&&process.env.BRAG_LOCAL_RELEASE_IDENTITY!==release.releaseIdentity)throw new Error('Authorized local release identity mismatch');
    return createLocalAnswerEngine(release);
  }).catch(error=>{prepared=undefined;throw error;});
  return prepared;
}
