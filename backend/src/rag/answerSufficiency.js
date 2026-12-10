import {tokenizeTechnical} from './lexicalRetrieval.js';
import {assessAnswerFacets} from './answerConcepts.js';
const language=new Set('please could would tell me about define describe give explain explanation work works mean means used use when where which why what is are does do how i we you a an the to in of for with and or on difference between briefly brief concise short detailed step by guide help understanding understand affect affects need needs correct purpose role behavior behaviour'.split(' '));
const semanticForm=token=>/^[a-z]{5,}$/.test(token)&&!/ss$|us$|is$/.test(token)?token.replace(/ies$/,'y').replace(/s$/,''):token;
export function decideAnswerSufficiency(analysis,candidates,release,{assess=assessAnswerFacets,compatibleIntent=()=>false}={}){
  const decision=(status,reason,accepted=[])=>({status,reason,answerIds:accepted.map(c=>c.answer.id)});
  if(!analysis.valid)return decision('ambiguous_question','invalid_question');
  if(analysis.repositoryEvidence)return decision('external_evidence_required','repository_or_runtime_facts_needed');
  if(analysis.currentInformation)return decision('current_information_required','time_sensitive_information');
  if(analysis.historyDependent)return decision('ambiguous_question','conversation_reference_unresolved');
  if(!candidates.length)return decision('insufficient_local_knowledge','no_eligible_answer');
  const exact=candidates.filter(c=>c.matchType==='reviewed_question');
  const conflicts=release.report.conflicts.flatMap(c=>c.answerIds);
  if(candidates.some(c=>conflicts.includes(c.answer.id)))return decision('conflicting_knowledge','conflicting_answer_sources');
  if(analysis.multipleQuestions&&!exact.length)return decision('synthesis_required','multiple_requirements_not_jointly_reviewed');
  const queryTerms=new Set(analysis.terms.filter(t=>!language.has(t)).map(semanticForm));
  const rejected=new Set();
  const accepted=candidates.filter(candidate=>{
    const a=candidate.answer,intents=a.supportedIntents||[a.intent];
    const reviewedWhy=candidate.matchType==='reviewed_question'&&analysis.intent==='troubleshooting'&&/^why\b/i.test(analysis.normalized)&&intents.includes('concept');
    const explanatoryDiagnostic=analysis.intent==='concept'&&a.facetRefs?.mechanism?.length&&intents.includes('troubleshooting');
    if(!intents.includes(analysis.intent)&&!reviewedWhy&&!explanatoryDiagnostic&&!compatibleIntent(analysis,a)){rejected.add('intent_mismatch');return false;}
    if(analysis.codeRequired&&!a.codeRefs?.length){rejected.add('unsupported_code');return false;}
    if(analysis.detail==='detailed'&&!a.detailedRefs?.length){rejected.add('unsupported_detail');return false;}
    if(analysis.technologies.some(t=>!(a.technologies||[]).includes(t))){rejected.add('technology_mismatch');return false;}
    if(analysis.versions.some(v=>!(a.versions||[]).map(s=>s.toLowerCase()).includes(v))){rejected.add('version_mismatch');return false;}
    if(a.comparisonTargets?.length&&analysis.intent==='comparison'&&!a.comparisonTargets.every(target=>tokenizeTechnical(target).every(t=>analysis.terms.includes(t))))return false;
    if(candidate.matchType==='reviewed_question')return true;
    // Ranking generates candidates; concept/anchor and source-backed facet
    // coverage independently determine whether an answer is complete.
    const anchorCovered=a.topicAnchors.some(anchor=>tokenizeTechnical(anchor).every(t=>queryTerms.has(semanticForm(t))));
    const rareTopicCovered=candidate.topicSignals.some(t=>queryTerms.has(semanticForm(t)))&&candidate.answerTerms.filter(t=>queryTerms.has(semanticForm(t))).length>=2;
    const coverage=assess(analysis,candidate,tokenizeTechnical);
    const sourceOverlap=candidate.answerTerms.filter(t=>queryTerms.has(semanticForm(t))).length;
    if(!anchorCovered&&!rareTopicCovered&&!candidate.conceptIds?.length&&!(coverage.covered&&sourceOverlap>=2)){rejected.add('topic_anchor_not_covered');return false;}
    if(!coverage.covered)rejected.add(coverage.unsupportedFacets.length?'required_answer_facet_missing':'answer_qualifier_not_supported');return coverage.covered;
  });
  if(analysis.versions.length&&!accepted.length)return decision('current_information_required','version_applicability_not_established');
  const preferred=analysis.intent==='troubleshooting'?accepted:accepted.filter(c=>!c.answer.id.startsWith('qa:diagnostic:'));
  const selected=preferred.length?preferred:accepted;
  if(selected.length>1&&new Set(selected.map(c=>JSON.stringify(c.answer.refs))).size>1)return decision('ambiguous_question','multiple_distinct_answers');
  if(!accepted.length)return decision(analysis.intent==='unknown'?'ambiguous_question':analysis.detail==='detailed'||analysis.multipleSubtopics?'synthesis_required':'insufficient_local_knowledge',[...rejected].sort().join(',')||'intent_topic_or_completeness_not_covered');
  return decision('local_answer_accepted','governed_answer_covers_request',[selected[0]]);
}
