import { assessAnswerFacets, essentialFacets } from '../src/rag/answerConcepts.js';
import { decideAnswerSufficiency } from '../src/rag/answerSufficiency.js';

// Closed inflection groups preserve quantities, versions, identifiers and negation.
const forms = [
  ['select','selects','selecting','selected'], ['pass','passes','passing','passed'],
  ['block','blocks','blocking','blocked'], ['export','exports','exporting','exported'],
  ['retrieve','retrieves','retrieving','retrieved'], ['page','pages','paging'],
  ['retry','retries','retrying','retried'], ['check','checks','checking','checked'],
  ['need','needs','needed'], ['order','orders','ordered','ordering'],
  ['release','releases','releasing','released'], ['store','stores','stored','storing'],
];
const canonical = new Map(forms.flatMap(group => group.map(word => [word, group[0]])));
const normalizeQualifier = word => canonical.get(word) ??
  (/^[a-z]{5,}$/.test(word) && !/(ss|us|is)$/.test(word) ? word.replace(/ies$/, 'y').replace(/s$/, '') : word);

export function decideWithReviewedFacets(analysis, candidates, release) {
  // A leading “must” is a behavioral question, not a free-standing qualifier.
  const behavioral = /^must /i.test(analysis.normalized);
  const request = behavioral ? { ...analysis, intent: 'concept', normalized: analysis.normalized.replace(/^must /i, 'does '),
    requiredFacets: [...new Set(['behavior', ...(analysis.requiredFacets || [])])] } : analysis;
  return decideAnswerSufficiency(request, candidates, release, {
    assess: (a,c,t) => assessAnswerFacets(a,c,t,{normalizeQualifier}),
    compatibleIntent: (a, answer) => ['definition','concept','implementation'].includes(a.intent) &&
      !a.multipleQuestions && (answer.concepts || []).length > 0 &&
      essentialFacets(a).every(facet => answer.facetRefs?.[facet]?.length) &&
      (!a.codeRequired || answer.codeRefs?.length > 0),
  });
}
