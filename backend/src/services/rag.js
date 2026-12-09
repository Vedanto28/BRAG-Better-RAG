import { retrieveHybridContext } from './hybridRagService.js';
import {currentRagRequest} from '../rag/ragRuntime.js';

/** Canonical retrieval response: chunks, both context strings, method, counts, status and fallback reason. */
export function retrieveContext(query, sources) {
  const pinned=currentRagRequest();
  if(pinned?.mode==='v2')return pinned.bundle.retriever.retrieve(query,{filters:pinned.bundle.contextOptions.filters||{},filterOptions:pinned.bundle.contextOptions.filterOptions||{},signal:sources?.signal});
  return retrieveHybridContext(query, sources);
}

export { retrieveHybridContext } from './hybridRagService.js';
export { retrieveKeywordContext } from './keywordRagService.js';
