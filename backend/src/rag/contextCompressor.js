import { tokenizeTechnical } from './lexicalRetrieval.js';

// Offsets are [start,end) UTF-16 code units in the original chunk_text, never token offsets.
// Paragraphs, complete structured investigation fields and fenced code are atomic. We do not
// split sentences, infer claim boundaries, paraphrase, or repair upstream partial chunks.
export function extractSourceUnits(text) {
  if (typeof text !== 'string') throw new Error('invalid_compression_text');
  const units = []; let start = 0, offset = 0, fence = null;
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) || []) {
    if (!fence && /^(?:Symptoms|Common Causes|Investigation Steps|Typical Evidence|Typical Fix|Code Search Hints|Keywords|Content):/.test(line) && offset > start) {
      units.push({start,end:offset});start=offset;
    }
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) { fence=marker[1]; }
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence=null;
    }
    offset += line.length;
    if (!fence && !line.trim()) { units.push({start,end:offset});start=offset; }
  }
  // Unclosed fenced blocks remain indivisible through end-of-source.
  if (start < text.length) units.push({start,end:text.length,...(fence?{incompleteFence:true}:{})});
  return units.filter(s=>text.slice(s.start,s.end).trim());
}

export function compressContextText(text, { query = '', fits = () => true, enabled = true, diagnosisOnly = false } = {}) {
  const units = extractSourceUnits(text);
  if (!text.trim()) return {text:'',spans:[],compressed:false,reason:'empty_source'};
  let remediation = false;
  const eligible = units.filter(span => {
    if (span.incompleteFence) return false;
    const value=text.slice(span.start,span.end);
    if (/^(?:Typical Fix|Code Search Hints):/m.test(value)) remediation=true;
    if (/^(?:Investigation Steps|Typical Evidence|Symptoms|Common Causes):/m.test(value)) remediation=false;
    return !(diagnosisOnly && remediation);
  });
  const join = spans => spans.map(s=>text.slice(s.start,s.end)).join('\n');
  // Keep attribution/header and qualifications together with source lines. No sentence splitting.
  if (eligible.length === units.length && fits(text)) return {text,spans:text?[{start:0,end:text.length}]:[],compressed:false};
  if (!enabled) {
    // Diagnosis-only field eligibility is a safety policy in every mode, independent
    // of optional budget-driven extraction. Keep all eligible fields or omit whole.
    const selected=join(eligible);
    return selected&&fits(selected)?{text:selected,spans:eligible,compressed:false,policyFiltered:eligible.length!==units.length}:
      {text:'',spans:[],compressed:false,reason:'complete_unit_over_budget_or_policy'};
  }
  const terms=new Set(tokenizeTechnical(query));
  const ranked=eligible.map(span=>({span,relevance:[...new Set(tokenizeTechnical(text.slice(span.start,span.end)))].filter(t=>terms.has(t)).length}))
    .sort((a,b)=>b.relevance-a.relevance || a.span.start-b.span.start);
  const retained=eligible.filter(span=>/\b(not|never|unless|only|may|might|must|cannot|version|Express [45])\b/i.test(text.slice(span.start,span.end)));
  if (retained.length && !fits(join(retained))) return {text:'',spans:[],compressed:true,reason:'qualifications_over_budget'};
  for (const {span,relevance} of ranked) {
    if (retained.includes(span)) continue;
    // Preserve qualification/negation lines even without keyword overlap, subject to complete-unit fit.
    if (!relevance && !/\b(not|never|unless|only|may|might|must|cannot|version|Express [45])\b/i.test(text.slice(span.start,span.end))) continue;
    const next=[...retained,span].sort((a,b)=>a.start-b.start);
    if (fits(join(next))) retained.push(span);
  }
  retained.sort((a,b)=>a.start-b.start);
  return {text:join(retained),spans:retained,compressed:true,...(!retained.length?{reason:'no_complete_unit_fits'}:{})};
}
