// Reviewed terminology equivalences, not query-specific answer overrides.
// Preserve identifiers, numbers and negation; never use edit distance on them.
export const ANSWER_POLICY_VERSION='concept-facets-v4';
const aliases=[
  [/\bnodejs\b|\bnode\.js\b/gi,'node'],[/\bpostgres\b/gi,'postgresql'],
  [/\bcomputationally heavy\b|\bcompute intensive\b|\bcpu intensive\b/gi,'cpu-intensive'],
  [/\btime out\b/gi,'timeout'],[/\bdelayed\b|\blater than expected\b/gi,'delay'],
  [/\bhigh offset\b/gi,'large offset'],[/\bdb\b/gi,'database'],
  [/\basynchronus\b/gi,'asynchronous'],[/\bpostgressql\b/gi,'postgresql'],
  [/\bbehaviour\b/gi,'behavior'],[/\bterminate\b/gi,'stop'],
  [/\bCPU bound\b|\bcpu-bound\b/gi,'cpu-intensive'],
  [/\bduplicate values?\b|\bsame values?\b/gi,'duplicate'],
  [/\broll back\b|\bund(?:o|oes|one)\b/gi,'rollback'],
  [/\btime(?:d|s)? out\b/gi,'timeout'],
  [/\bslow\b/gi,'inefficient'],[/\bexecuted\b|\bexecutes\b/gi,'execute'],
  [/\bcomputed\b|\bcomputes\b/gi,'compute'],
  [/\btoo many requests\b/gi,'rate limiting'],
  [/\bcomputationally expensive\b|\bheavy computation\b/gi,'cpu-intensive'],
  [/\bbackground thread\b/gi,'worker thread'],
  [/\bin-flight\b/gi,'ongoing'],[/\bshut down\b/gi,'shutdown']
];
export const technologyTerms=Object.freeze({PostgreSQL:['sql','database'],Node:['javascript','application'],Express:['node','javascript','application'],HTTP:['request','response']});
export function normalizeConceptText(value){let text=String(value);for(const [pattern,replacement]of aliases)text=text.replace(pattern,replacement);return text;}
// Only explicit independently phrased clauses are split. Pronoun-bearing facets
// are not guessed; the normal history/ambiguity gates apply to each clause.
export function splitQuestionFacets(query){
  if(typeof query!=='string')return [];
  const parts=query.split(/\s*(?:;|\?\s+|,?\s+and\s+(?=(?:what|how|why|when|can|does|which)\b)|,\s*(?=(?:what|how|why|when|can|does|which)\b))\s*/i).filter(Boolean);
  return parts.length>1?parts.map(p=>p.trim()):[query];
}
export function requestedFacets(query){
  const facets=[];
  if(/\b(code|snippet|example)\b/i.test(query))facets.push('example');
  if(/\b(limitations?|drawbacks?|trade.?offs?)\b/i.test(query))facets.push('limitation');
  if(/\b(compare|difference|versus|vs)\b/i.test(query))facets.push('comparison');
  if(/\b(implement|install|configure|how (?:do|can) i)\b/i.test(query))facets.push('implementation');
  return facets;
}
export const ANSWER_FACETS=Object.freeze(['definition','mechanism','purpose','behavior','comparison','limitation','cause','investigation','remediation','implementation','example']);
// Facets address what the question asks, separately from which concept it names.
export function essentialFacets(analysis){
  if(analysis.requiredFacets?.length)return analysis.requiredFacets;
  if(analysis.intent==='troubleshooting')return ['cause','investigation','remediation'];
  if(/^why\b/i.test(analysis.normalized))return ['mechanism'];
  if(/^when|\bwhat .* (?:for|useful)\b/i.test(analysis.normalized))return ['purpose'];
  if(/^can|^does|^do|^is|^are|\bwhat happens\b/i.test(analysis.normalized))return ['behavior'];
  return [analysis.intent==='definition'?'definition':'mechanism'];
}
export function matchedConcepts(query,answer){
  const text=' '+normalizeConceptText(query).toLowerCase().replace(/[^\w.()-]+/g,' ')+' ';
  return (answer.concepts||[]).filter(c=>c.aliases.some(alias=>{
    const normalized=normalizeConceptText(alias).toLowerCase().replace(/[^\w.()-]+/g,' ');
    return text.includes(' '+normalized+' ');
  }));
}
const discourse=new Set('please tell me explain explanation describe define what happens happen happening why how when where which who is are does do did can could should would will may might a an the to in on at of for with by from as it its i my we our you be been being get gets use used using work works working perform performs expected about give mean means and or difference between briefly brief concise short detailed step guide help understanding understand affect affects need needs correct purpose role behavior behaviour'.split(' '));
const inflect=t=>/^[a-z]{5,}$/.test(t)&&!/ss$|us$|is$/.test(t)?t.replace(/ies$/,'y').replace(/s$/,''):t;
// Unannotated entries retain the reviewed FAQ vocabulary for compatibility.
// Annotated entries require a concept plus independently source-linked facets;
// residual qualifiers are checked against governed answer/question vocabulary.
// Unknown modifiers are never discarded merely because a topic matched.
export function assessAnswerFacets(analysis,candidate,tokenize,{normalizeQualifier=inflect}={}){
  const terms=text=>tokenize(normalizeConceptText(text)).map(normalizeQualifier);
  const a=candidate.answer;
  const concepts=matchedConcepts(analysis.normalized,a);
  const available=new Set(terms([...candidate.answerTerms,...candidate.questionTerms,...a.topicAnchors,...concepts.flatMap(c=>c.aliases),...(a.technologies||[]).flatMap(t=>technologyTerms[t]||[])].join(' ')));
  // Request operators name the desired facets, not additional domain facts.
  // Remove them only when the governed entry contains the corresponding spans.
  const operators=new Set();
  if(analysis.intent==='troubleshooting'&&a.facetRefs?.cause?.length&&a.facetRefs?.investigation?.length&&a.facetRefs?.remediation?.length)
    for(const term of ['diagnose','troubleshoot','investigate','possible','cause','investigation','step','resolution','remediation'])operators.add(term);
  const requirements=[...new Set(terms(analysis.normalized).filter(t=>!discourse.has(t)&&!operators.has(t)))];
  const missing=requirements.filter(t=>!available.has(t));
  const topic=terms(a.topicAnchors.join(' '));
  const matchedTopic=topic.filter(t=>requirements.includes(t));
  const unsupportedFacets=(concepts.length?essentialFacets(analysis):analysis.requiredFacets||[]).filter(f=>{
    if(a.facetRefs?.[f]?.length)return false;
    // A plain request to explain a definition may return that definition; an
    // explicit why/how request still requires a source-backed mechanism.
    if(f==='mechanism'&&/^explain\b/i.test(analysis.normalized)&&!/^explain (?:why|how)\b/i.test(analysis.normalized)&&a.facetRefs?.definition?.length)return false;
    if(f==='example')return !a.codeRefs?.length&&!a.facets?.includes('example');
    if(f==='implementation')return !['implementation','configuration','troubleshooting'].includes(a.intent)&&!a.facets?.includes('implementation');
    if(f==='comparison')return a.intent!=='comparison'&&!a.facets?.includes('comparison');
    if(f==='limitation')return !a.facets?.includes('limitation');
    return true;
  });
  return {covered:requirements.length>=(concepts.length?1:2)&&missing.length===0&&unsupportedFacets.length===0,missing,unsupportedFacets,matchedTopic,conceptIds:concepts.map(c=>c.id)};
}
