const parentId = chunk => chunk.metadata?.parentRecordId || chunk.metadata?.id || chunk.id;
const unique = values => [...new Set(values)];
export function percentile(values, quantile) {
  if (!values.length) return null;
  const ordered = [...values].sort((a,b) => a-b);
  return ordered[Math.max(0, Math.ceil(quantile * ordered.length)-1)];
}
export function summarizeTimes(values) {
  return { samples: values.length, medianMs: percentile(values, .5), p95Ms: percentile(values, .95) };
}
export function validatePartitions(fixtures, partitions) {
  const splits = ['development', 'heldOut', 'ambiguous', 'noRelevant'];
  const assignments = new Map();
  for (const split of splits) for (const id of partitions[split]) {
    if (assignments.has(id) || !fixtures.some(f => f.id === id)) throw new Error('Invalid evaluation partition');
    assignments.set(id, split);
  }
  if (assignments.size !== fixtures.length) throw new Error('Incomplete evaluation partition');
  for (const group of partitions.topicGroups) {
    if (new Set(group.map(id => assignments.get(id))).size !== 1) throw new Error('Topic leakage across partitions');
  }
  // Shared labelled parents must not cross tuning/evaluation, including complementary siblings.
  const devParents = new Set(fixtures.filter(f => assignments.get(f.id) === 'development').flatMap(f => f.relevantParentIds));
  if (fixtures.some(f => assignments.get(f.id) === 'heldOut' && f.relevantParentIds.some(p => devParents.has(p)))) throw new Error('Parent leakage across partitions');
  return assignments;
}

export function evaluateRanking(fixture, chunks, { requestedDepth, candidates = chunks, completeParentLabels = false, gradedJudgments } = {}) {
  const relevant = new Set(fixture.relevantParentIds);
  const parents = chunks.map(parentId), uniqueParents = unique(parents);
  const rank = uniqueParents.findIndex(id => relevant.has(id));
  const firstChunk = parents.findIndex(id => relevant.has(id));
  const sectionMatch = chunk => fixture.sectionLabels?.some(label => label.parentRecordId === parentId(chunk) && label.sectionType === chunk.metadata?.sectionType);
  const sectionRank = chunks.findIndex(sectionMatch);
  const hit = sequence => Object.fromEntries([1,3,5].map(k => [`hitAt${k}`, requestedDepth >= k ? Number(sequence.slice(0,k).some(id => relevant.has(id))) : null]));
  const complete = completeParentLabels && relevant.size > 0;
  const found = uniqueParents.filter(id => relevant.has(id)).length;
  let ndcg = null;
  if (gradedJudgments && Object.values(gradedJudgments).every(g => Number.isFinite(g) && g >= 0)) {
    const dcg = values => values.reduce((sum,g,i) => sum + (2**g-1)/Math.log2(i+2),0);
    const ideal = dcg(Object.values(gradedJudgments).sort((a,b)=>b-a).slice(0,requestedDepth));
    ndcg = ideal ? dcg(uniqueParents.slice(0,requestedDepth).map(id=>gradedJudgments[id]||0))/ideal : null;
  }
  return {
    firstKChunks: hit(parents), firstKUniqueParents: hit(uniqueParents),
    reciprocalRank: rank < 0 ? 0 : 1/(rank+1), chunkReciprocalRank: firstChunk < 0 ? 0 : 1/(firstChunk+1),
    parentPrecision: complete ? found/Math.max(1,uniqueParents.length) : null,
    parentRecall: complete ? found/relevant.size : null, nDCG: ndcg,
    candidateRecall: complete ? unique(candidates.map(parentId)).filter(id=>relevant.has(id)).length/relevant.size : null,
    candidateTargetCoverage: relevant.size ? unique(candidates.map(parentId)).filter(id=>relevant.has(id)).length/relevant.size : null,
    sectionHitAt3: fixture.sectionLabels?.length ? Number(chunks.slice(0,3).some(sectionMatch)) : null,
    sectionReciprocalRank: fixture.sectionLabels?.length ? (sectionRank < 0 ? 0 : 1/(sectionRank+1)) : null,
    duplicateParentRate: chunks.length ? (chunks.length-uniqueParents.length)/chunks.length : 0,
    falseRetrieval: fixture.parentLabelStatus === 'reviewed-no-relevant' ? Number(chunks.length > 0) : null,
    contextCharacters: chunks.reduce((sum,c)=>sum+c.chunk_text.length,0),
    labelLimitation: complete ? null : 'Target labels are not exhaustive; precision, recall and nDCG are not inferred.'
  };
}

export function summarizeEvaluation(rows) {
  const average = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
  const keys = ['reciprocalRank','sectionHitAt3','sectionReciprocalRank','duplicateParentRate','falseRetrieval','contextCharacters','parentPrecision','parentRecall','candidateRecall','candidateTargetCoverage','nDCG'];
  return { queries:rows.length,
    ...Object.fromEntries(keys.map(key=>[key, average(rows.map(r=>r.metrics[key]).filter(v=>v!==null))])),
    firstKChunks:Object.fromEntries([1,3,5].map(k=>[`hitAt${k}`,average(rows.map(r=>r.metrics.firstKChunks[`hitAt${k}`]).filter(v=>v!==null))])),
    firstKUniqueParents:Object.fromEntries([1,3,5].map(k=>[`hitAt${k}`,average(rows.map(r=>r.metrics.firstKUniqueParents[`hitAt${k}`]).filter(v=>v!==null))]))
  };
}
