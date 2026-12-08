export function createCitationLedger() {
  const assigned = new Map();
  return Object.freeze({
    peek: key => assigned.get(key) || `[R${assigned.size+1}]`,
    include(key) { if (!assigned.has(key)) assigned.set(key,`[R${assigned.size+1}]`);return assigned.get(key); },
    labels: () => [...assigned.values()]
  });
}
export function checkContextCitations(text, citationMap, previousLabels = []) {
  if (typeof text !== 'string') return { valid:false,unknown:[],omitted:[],malformed:['non-string response'],semanticSupportVerified:false };
  const matches=[...text.matchAll(/\[\s*[rR][^\]\n]*(?:\]|(?=\n)|$)/g)];
  const tokens=matches.map(m=>m[0]);
  const validTokens=tokens.filter(t=>/^\[R[1-9]\d*\]$/.test(t));
  const missing=[...new Set(validTokens.filter(t=>!Object.hasOwn(citationMap,t)))];
  const omitted=missing.filter(t=>previousLabels.includes(t)),unknown=missing.filter(t=>!previousLabels.includes(t));
  // Retain locations rather than echoing arbitrary generated text in diagnostics.
  const malformed=matches.filter(m=>!/^\[R[1-9]\d*\]$/.test(m[0])).map(m=>({start:m.index,end:m.index+m[0].length,reason:'malformed_identifier'}));
  return {valid:!unknown.length&&!omitted.length&&!malformed.length,unknown,omitted,malformed,semanticSupportVerified:false};
}
export function quoteContextData(data) {
  // Escape brackets and tag delimiters inside JSON strings; only allocator-owned
  // labels outside the payload are prompt citations. JSON decoding is lossless.
  return JSON.stringify(data).replace(/"(?:\\.|[^"\\])*"/g, token=>token.replace(/[\[\]<>]/g,c=>`\\u${c.charCodeAt(0).toString(16).padStart(4,'0')}`));
}
