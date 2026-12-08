const STOP_WORDS = new Set('a an the is are of to in on for with and or do does why what how my we i can should it be from'.split(' '));
export function tokenizeTechnical(text) {
  if (typeof text !== 'string') return [];
  const tokens = [];
  for (const raw of text.toLowerCase().match(/[a-z0-9_]+(?:[.-][a-z0-9_]+)*(?:\(\))?/g) || []) {
    const variants = new Set([raw, raw.replace(/\(\)$/, ''), ...raw.replace(/\(\)$/, '').split(/[.-]/)]);
    for (const token of variants) if (token && !STOP_WORDS.has(token)) tokens.push(token);
  }
  return tokens;
}
export function technicalIdentifiers(query) {
  return [...new Set([...(query.match(/\b(?:[A-Z][A-Z0-9_]{2,}|\d{2}[A-Z0-9]{3})\b/g) || []),
    ...(query.match(/\b(?:EADDRINUSE|ECONNRESET|JWT|SQLSTATE|\d{2}[a-z0-9]{3})\b/gi) || []),
    ...(query.match(/\b[a-zA-Z_][\w]*(?:[._-][\w]+)+(?:\(\))?/g) || []),
    ...(query.match(/\b(?:HTTP\s+\d{3}|Express\s+[45]|npm\s+ci|SQLSTATE\s+\w+)\b/gi) || [])].map(s => s.toLowerCase()))];
}
export function queryFeatures(query, chunk) {
  const terms = [...new Set(tokenizeTechnical(query))];
  const local = chunk.metadata.searchable.section.text;
  const localSet = new Set(tokenizeTechnical(local));
  const titleSet = new Set(tokenizeTechnical(chunk.metadata.searchable.parent.title));
  const coverage = set => terms.length ? terms.filter(t => set.has(t)).length / terms.length : 0;
  const ids = technicalIdentifiers(query);
  const text = local.toLowerCase();
  const exactMatches = ids.filter(id => text.includes(id) && (id.includes(' ') || localSet.has(id) || localSet.has(id.replace(/\(\)$/, ''))));
  return { localCoverage: coverage(localSet), titleCoverage: coverage(titleSet),
    exactIdentifierMatch: ids.length ? exactMatches.length / ids.length : 0, exactMatches };
}

export function buildLexicalIndex(chunks, { k1 = 1.2, b = 0.75, parentWeight = 0.2, exactWeight = 2 } = {}) {
  if (!(k1 > 0 && k1 <= 5 && b >= 0 && b <= 1 && parentWeight >= 0 && parentWeight <= 0.5 && exactWeight >= 0 && exactWeight <= 5)) throw new Error('invalid_lexical_configuration');
  const df = new Map();
  const documents = chunks.map(chunk => {
    const terms = tokenizeTechnical(chunk.metadata.searchable.section.text), frequency = new Map();
    for (const term of terms) frequency.set(term, (frequency.get(term) || 0) + 1);
    for (const term of frequency.keys()) df.set(term, (df.get(term) || 0) + 1);
    return { chunk, frequency, length: terms.length,
      parentTerms: new Set(tokenizeTechnical(chunk.metadata.searchable.parent.keywords.join(' '))) };
  });
  const averageLength = documents.reduce((n,d) => n+d.length, 0) / Math.max(1,documents.length) || 1;
  return Object.freeze({ size: chunks.length,
    search(query, { eligibleIds = chunks.map(c=>c.id), limit = 12 } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('invalid_lexical_limit');
      const terms = [...new Set(tokenizeTechnical(query))];
      if (!terms.length) return [];
      const eligible = new Set(eligibleIds), ranked = [];
      for (const doc of documents) {
        if (!eligible.has(doc.chunk.id)) continue;
        let bm25 = 0;
        for (const term of terms) {
          const tf = doc.frequency.get(term) || 0;
          if (!tf) continue;
          const idf = Math.log(1 + (documents.length - df.get(term) + 0.5) / (df.get(term) + 0.5));
          bm25 += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * doc.length / averageLength));
        }
        if (!bm25) continue; // Parent keywords cannot independently summon unrelated siblings.
        const features = queryFeatures(query, doc.chunk);
        const parentContext = terms.filter(t=>doc.parentTerms.has(t)).length / terms.length;
        const score = bm25 + exactWeight * features.exactIdentifierMatch + parentWeight * Math.min(1,(features.titleCoverage+parentContext)/2);
        ranked.push({ ...doc.chunk, score, lexicalFeatures: { bm25, ...features, parentContext } });
      }
      return ranked.sort((a,b)=>b.score-a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0,limit);
    }
  });
}
