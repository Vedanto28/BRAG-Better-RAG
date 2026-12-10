import {randomUUID} from 'node:crypto';
import {checkContextCitations} from './contextCitations.js';
// Compose independently accepted results only. No connecting factual claims are generated.
export function composeLocalAnswers(results,questions,{maxChars=12000}={}){
  if(results.length<2||results.length>3||results.some(r=>r.metadata.localAnswer.decision!=='local_answer_accepted'))return null;
  const units=[],map={},sections=[],seen=new Map();
  for(const [i,result]of results.entries()){
    const labels=new Map();
    for(const unit of result.metadata.contextAssembly.selectedContextUnits){
      const key=JSON.stringify([unit.provenance.parentRecordId,unit.provenance.contentHash,unit.spans]);
      let label=seen.get(key);
      if(!label){label=`[R${units.length+1}]`;seen.set(key,label);const copy=structuredClone(unit);copy.label=label;units.push(copy);map[label]=copy.provenance;}
      labels.set(unit.label,label);
    }
    const text=result.answer.replace(/\[R\d+\]/g,label=>labels.get(label)||label);
    // Numeric headings avoid rendering unsanitized private query text as Markdown.
    sections.push(`Part ${i+1}\n\n${text}`);
  }
  const answer=sections.join('\n\n');if(answer.length>maxChars||units.length>24)return null;
  const metadata=structuredClone(results[0].metadata),citation=checkContextCitations(answer,map);
  if(!citation.valid)return null;
  metadata.ragV2.requestId=randomUUID();metadata.contextAssembly.selectedContextUnits=units;metadata.contextAssembly.citationMap=map;
  metadata.localAnswer.answerIds=[...new Set(results.flatMap(r=>r.metadata.localAnswer.answerIds))];
  metadata.localAnswer.reason='all_independent_facets_covered';metadata.localAnswer.facetCount=questions.length;
  metadata.localAnswer.cacheHit=false;metadata.localAnswer.latencyMs=results.reduce((n,r)=>n+r.metadata.localAnswer.latencyMs,0);
  metadata.retrieval.chunkIds=[...new Set(units.map(u=>u.id))];metadata.retrieval.keywordMatchesCount=results.reduce((n,r)=>n+r.metadata.retrieval.keywordMatchesCount,0);
  metadata.contextCitationValidation=citation;metadata.finalContextCitationValidation=citation;
  return {answer,metadata};
}
