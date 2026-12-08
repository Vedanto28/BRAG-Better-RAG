const fields = {
  parentRecordId: c => c.metadata?.parentRecordId, recordType: c => c.metadata?.recordType,
  category: c => c.category, source: c => c.source,
  technology: c => c.metadata?.applicability?.technology,
  versionScope: c => c.metadata?.applicability?.versionScope,
  sectionType: c => c.metadata?.sectionType, corpusIdentity: c => c.metadata?.corpusIdentity
};
const normalize = value => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

// Values within one filter are OR; different fields are AND. Unknown values are
// reported separately and excluded by default, never labelled a known mismatch.
export function filterExperimentalChunks(chunks, filters = {}, { mode = 'exact', unknown = 'exclude' } = {}) {
  if (!['exact', 'normalized'].includes(mode) || !['exclude', 'include'].includes(unknown)) throw new Error('Invalid filter mode or unknown policy');
  const entries = Object.entries(filters).map(([key, value]) => {
    const values = Array.isArray(value) ? value : [value];
    if (!Object.hasOwn(fields, key) || !values.length || !values.every(v => typeof v === 'string' && v.trim())) throw new Error(`Invalid filter: ${key}`);
    return [key, values];
  });
  const result = { matches: [], unknown: [], mismatches: [] };
  for (const chunk of chunks) {
    let missing = false, mismatch = false;
    for (const [key, expected] of entries) {
      const actual = fields[key](chunk);
      if (typeof actual !== 'string' || !actual.trim() || (/^(unknown|unspecified|not specified)$/i.test(actual.trim()) && ['technology', 'versionScope'].includes(key))) { missing = true; continue; }
      const transform = mode === 'normalized' && !['parentRecordId', 'corpusIdentity'].includes(key) ? normalize : v => v;
      if (!expected.some(value => transform(value) === transform(actual))) mismatch = true;
    }
    if (mismatch) result.mismatches.push(chunk);
    else if (missing) { result.unknown.push(chunk); if (unknown === 'include') result.matches.push(chunk); }
    else result.matches.push(chunk);
  }
  return result;
}
