import {assertKnowledgeRelease,normalizeQuestion} from './knowledgeRelease.js';
import {buildLexicalIndex,tokenizeTechnical} from './lexicalRetrieval.js';
import {filterExperimentalChunks} from './metadataFilters.js';
import {answerSourceText} from './answerSource.js';
import {normalizeConceptText,matchedConcepts} from './answerConcepts.js';
export function buildQuestionAnswerIndex(release,{rankCandidates}={}){
  assertKnowledgeRelease(release);const exact=new Map(),byId=new Map(release.answers.map(a=>[a.id,a]));
  const documents=release.answers.map(a=>{
    for(const q of [a.question,...a.variations]){const key=normalizeQuestion(q);if(!exact.has(key))exact.set(key,[]);exact.get(key).push(a.id);}
    const record=release.getRecord(a.refs[0].parentRecordId),base=release.snapshot.index.getChildren(record.id)[0];
    const answerText=a.refs.map(ref=>answerSourceText(release.getRecord(ref.parentRecordId),ref).slice(ref.start,ref.end));
    return {...base,id:a.id,metadata:{...base.metadata,searchable:{parent:{...base.metadata.searchable.parent,title:a.question},section:{text:normalizeConceptText([a.question,...a.variations,...a.topicAnchors,...(a.concepts||[]).flatMap(c=>c.aliases),...answerText].join('\n'))}}}};
  });
  const lexical=buildLexicalIndex(documents);
  const answerTokens=new Map(release.answers.map(a=>[a.id,[...new Set(a.refs.flatMap(ref=>tokenizeTechnical(answerSourceText(release.getRecord(ref.parentRecordId),ref).slice(ref.start,ref.end))))]]));
  const frequency=new Map();for(const terms of answerTokens.values())for(const term of terms)frequency.set(term,(frequency.get(term)||0)+1);
  const describeCandidate=(id,query)=>{
    const answer=byId.get(id);
    if(!answer)return null;
    return {id,answer,questionTerms:[...new Set([answer.question,...answer.variations].flatMap(tokenizeTechnical))],
      answerTerms:answerTokens.get(id),conceptIds:matchedConcepts(query,answer).map(c=>c.id),
      topicSignals:answerTokens.get(id).filter(term=>term.length>=4&&frequency.get(term)<=2)};
  };
  return Object.freeze({releaseIdentity:release.releaseIdentity,describeCandidate,
    search(query,{filters={},filterOptions={},refKind='refs'}={}){
      const eligible=filterExperimentalChunks(release.snapshot.chunks,filters,filterOptions);
      const valid=id=>(byId.get(id)[refKind]?.length?byId.get(id)[refKind]:byId.get(id).refs).every(ref=>{
        const text=answerSourceText(release.getRecord(ref.parentRecordId),ref).slice(ref.start,ref.end);
        return eligible.matches.some(c=>c.metadata.parentRecordId===ref.parentRecordId&&c.chunk_text.includes(text));
      });
      const exactIds=(exact.get(normalizeQuestion(query))||[]).filter(valid);
      if(exactIds.length)return exactIds.map(id=>({...describeCandidate(id,query),score:null,matchType:'reviewed_question'}));
      const eligibleIds=release.answers.filter(a=>valid(a.id)).map(a=>a.id);
      const baseline=lexical.search(normalizeConceptText(query),{eligibleIds,limit:12});
      const alternate=rankCandidates?.(query,baseline,eligibleIds);
      const ranked=alternate?alternate.filter(row=>eligibleIds.includes(row.id)).slice(0,12):baseline;
      return ranked.map(row=>({...describeCandidate(row.id,query),score:row.score,matchType:'lexical_candidate'}));
    }});
}
