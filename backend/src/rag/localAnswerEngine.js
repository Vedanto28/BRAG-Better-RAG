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
import {splitQuestionFacets,ANSWER_POLICY_VERSION} from './answerConcepts.js';
import {composeLocalAnswers} from './answerComposition.js';
export function createLocalAnswerEngine(release,{cacheSize=0,rankCandidates,decide=decideAnswerSufficiency}={}){
  assertKnowledgeRelease(release);if(!Number.isInteger(cacheSize)||cacheSize<0||cacheSize>512)throw new Error('Invalid local cache bound');
  const index=buildQuestionAnswerIndex(release,{rankCandidates}),cache=new Map(),counters=new Map();
  const recordCounter=(decision,domain='unknown')=>{const key=`${domain}:${decision}`;counters.set(key,(counters.get(key)||0)+1);};
  const engine=Object.freeze({release,index,
    answer(query,{history=[],filters={},filterOptions={},signal,_facet=false}={}){
      const start=performance.now();if(signal?.aborted)throw new Error('request_cancelled');
      const analysis=analyzeQuestion(query,{history});
      if(analysis.historyDependent&&history.length<=20&&/^(?:how does (?:that|it) work\??|what about (?:its|the) limitations\??|give me an example\.?|explain that\??|can you compare it with .{2,100}\??)$/i.test(query.trim())){
        const previous=[...history].reverse().find(m=>m.role==='user'&&typeof m.content==='string');
        if(previous){const p=analyzeQuestion(previous.content),matches=index.search(previous.content,{filters,filterOptions});
          if(p.valid&&!p.repositoryEvidence&&!p.currentInformation&&!p.historyDependent){
            const prior=decide(p,matches,release);
            if(prior.status==='local_answer_accepted'){
              const chosen=release.answers.find(a=>a.id===prior.answerIds[0]);
              const topic=release.getRecord(chosen.refs[0].parentRecordId).title;
              const compare=query.match(/^can you compare it with (.+?)\??$/i);
              const resolved=compare?`Compare ${topic} with ${compare[1]}`:/limitations/i.test(query)?`What are the limitations of ${topic}?`:/example/i.test(query)?`Give a code example for ${topic}`:`Explain ${topic}`;
              return engine.answer(resolved,{history:[],filters,filterOptions,signal,_facet:!compare});
            }
          }
        }
      }
      const comparison=!_facet&&typeof query==='string'&&query.match(/^compare (.{2,120}?) (?:with|versus|vs\.?) (.{2,120}?)[?.]?$/i);
      const facets=comparison?[`What is ${comparison[1]}?`,`What is ${comparison[2]}?`]:splitQuestionFacets(query);
      if(!_facet&&analysis.valid&&!analysis.repositoryEvidence&&!analysis.currentInformation&&!analysis.historyDependent&&facets.length>1&&facets.length<=3){
        const parts=[];
        for(let q of facets){
          // A pronoun inside a compound may refer only to its first, independently
          // accepted concept. It never inherits facts from a different request.
          if(parts.length&&/\b(it|its)\b/i.test(q)&&parts[0].metadata.localAnswer.answerIds.length===1){
            const first=release.answers.find(a=>a.id===parts[0].metadata.localAnswer.answerIds[0]);
            if(first){const topic=release.getRecord(first.refs[0].parentRecordId).title;q=q.replace(/\bits\b/gi,`${topic}'s`).replace(/\bit\b/gi,topic);}
          }
          parts.push(engine.answer(q,{history,filters,filterOptions,signal,_facet:true}));
        }
        // Cross-technology questions are fine, but explicit contradictory versions
        // are not silently combined. Each facet still passes its own applicability gate.
        const versions=facets.flatMap(q=>analyzeQuestion(q).versions);
        const compatible=!versions.some((v,i)=>versions.some((w,j)=>i!==j&&v.split(' ')[0]===w.split(' ')[0]&&v!==w));
        const composed=compatible&&composeLocalAnswers(parts,facets);if(composed){
          if(comparison){composed.answer='Comparison of supported definitions; operational trade-offs require additional governed evidence.\n\n'+composed.answer;composed.metadata.localAnswer.comparisonScope='definitions';}
          return composed;
        }
      }
      const key=sha256({question:normalizeQuestion(query),intent:analysis.intent,release:release.releaseIdentity,policy:ANSWER_POLICY_VERSION,filters,filterOptions,detail:analysis.detail,code:analysis.codeRequired});
      let cached=cache.get(key),candidates,decision;
      if(cached&&!analysis.historyDependent&&!analysis.repositoryEvidence&&!analysis.currentInformation){decision=cached.decision;candidates=cached.candidates;}
      else{candidates=analysis.valid?index.search(query,{filters,filterOptions,refKind:analysis.codeRequired?'codeRefs':analysis.detail==='detailed'?'detailedRefs':'refs'}):[];decision=decide(analysis,candidates,release);}
      const chosen=release.answers.find(a=>a.id===decision.answerIds[0]),units=[],citationMap={};
      if(chosen){
        const refs=analysis.codeRequired?chosen.codeRefs:analysis.detail==='detailed'?chosen.detailedRefs:chosen.refs;
        const eligibleIds=new Set(filterExperimentalChunks(release.snapshot.chunks,filters,filterOptions).matches.map(c=>c.id));
        for(const ref of refs){const parent=release.getRecord(ref.parentRecordId),text=answerSourceText(parent,ref).slice(ref.start,ref.end),chunk=release.snapshot.index.getChildren(parent.id).find(c=>eligibleIds.has(c.id)&&c.chunk_text.includes(text));
          if(!chunk)throw new Error('Answer span is not reconstructable from the pinned corpus');
          const offset=chunk.chunk_text.indexOf(text),label=`[R${units.length+1}]`,provenance={chunkId:chunk.id,parentRecordId:parent.id,corpusIdentity:release.corpusIdentity,knowledgeReleaseIdentity:release.releaseIdentity,answerId:chosen.id,answerVersion:chosen.answerVersion,sectionType:chunk.metadata.sectionType,sourceFile:chunk.source,sourceReferences:parent.sourceReferences,contentHash:chunk.metadata.contentHash,metadataHash:chunk.metadata.metadataHash,retainedSourceSpans:[{start:offset,end:offset+text.length}],origin:'local_answer'};
          units.push({id:chunk.id,label,text,source:chunk.source,title:parent.title,answerField:ref.field,evidenceType:chunk.metadata.recordType==='diagnostic'?'diagnostic_hypothesis':'curated_general',provenance,spans:provenance.retainedSourceSpans});citationMap[label]=provenance;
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
  return engine;
}
const load=createKnowledgeReleaseLoader();let prepared;
export function getConfiguredLocalEngine(){
  if(!prepared)prepared=load().then(release=>{
    if(process.env.BRAG_LOCAL_RELEASE_IDENTITY&&process.env.BRAG_LOCAL_RELEASE_IDENTITY!==release.releaseIdentity)throw new Error('Authorized local release identity mismatch');
    return createLocalAnswerEngine(release);
  }).catch(error=>{prepared=undefined;throw error;});
  return prepared;
}
