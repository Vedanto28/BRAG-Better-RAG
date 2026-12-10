import {assertKnowledgeRelease,normalizeQuestion} from './knowledgeRelease.js';
import {buildLexicalIndex,tokenizeTechnical} from './lexicalRetrieval.js';
import {filterExperimentalChunks} from './metadataFilters.js';
import {answerSourceText} from './answerSource.js';
import {normalizeConceptText,matchedConcepts} from './answerConcepts.js';
export function buildQuestionAnswerIndex(release){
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
  return Object.freeze({releaseIdentity:release.releaseIdentity,
    search(query,{filters={},filterOptions={},refKind='refs'}={}){
      const eligible=filterExperimentalChunks(release.snapshot.chunks,filters,filterOptions);
      const valid=id=>(byId.get(id)[refKind]?.length?byId.get(id)[refKind]:byId.get(id).refs).every(ref=>{
        const text=answerSourceText(release.getRecord(ref.parentRecordId),ref).slice(ref.start,ref.end);
        return eligible.matches.some(c=>c.metadata.parentRecordId===ref.parentRecordId&&c.chunk_text.includes(text));
      });
      const exactIds=(exact.get(normalizeQuestion(query))||[]).filter(valid);
      const ranked=exactIds.length?exactIds.map(id=>({id,score:null,matchType:'reviewed_question'})):
        lexical.search(normalizeConceptText(query),{eligibleIds:release.answers.filter(a=>valid(a.id)).map(a=>a.id),limit:12}).map(c=>({id:c.id,score:c.score,matchType:'lexical_candidate'}));
      return ranked.map(row=>({...row,answer:byId.get(row.id),questionTerms:[...new Set([byId.get(row.id).question,...byId.get(row.id).variations].flatMap(tokenizeTechnical))],
        answerTerms:answerTokens.get(row.id),conceptIds:matchedConcepts(query,byId.get(row.id)).map(c=>c.id),topicSignals:answerTokens.get(row.id).filter(term=>term.length>=4&&frequency.get(term)<=2)}));
    }});
}
