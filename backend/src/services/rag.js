import { retrieveHybridContext } from './hybridRagService.js';

/** Canonical retrieval response: chunks, both context strings, method, counts, status and fallback reason. */
export function retrieveContext(query, sources) {
  return retrieveHybridContext(query, sources);
}

export { retrieveHybridContext } from './hybridRagService.js';
export { retrieveKeywordContext } from './keywordRagService.js';
