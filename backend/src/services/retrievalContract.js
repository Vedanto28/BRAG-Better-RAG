// The single response shape consumed by the agent, MCP server, and evaluation tools.
export function formatKnowledgeEntry(entry) {
  if (entry.symptoms || entry.investigationSteps) {
    const list = value => Array.isArray(value) ? value.join('; ') : value || '';
    return `Diagnostic Topic: ${entry.title || entry.id}\nCategory: ${entry.category || ''}\nSymptoms: ${list(entry.symptoms)}\nCommon Causes: ${list(entry.commonCauses)}\nInvestigation Steps: ${list(entry.investigationSteps)}\nTypical Evidence: ${entry.typicalEvidence || ''}\nTypical Fix: ${entry.typicalFix || ''}\nCode Search Hints: ${list(entry.codeSearchHints)}`;
  }
  return `Topic: ${entry.topic || entry.id}\nCategory: ${entry.category || ''}\nContent: ${entry.content || ''}\nKeywords: ${Array.isArray(entry.keywords) ? entry.keywords.join(', ') : ''}`;
}

export function normalizeChunk(match) {
  const metadata = match.metadata && typeof match.metadata === 'object' ? match.metadata : match;
  return {
    id: match.id,
    chunk_text: match.chunk_text || formatKnowledgeEntry(metadata),
    category: match.category || metadata.category || 'general',
    source: match.source || 'keyword',
    metadata,
    ...(match.score === undefined ? {} : { score: match.score }),
    ...(match.fusedScore === undefined ? {} : { fusedScore: match.fusedScore })
  };
}

export function isDiagnosticChunk(chunk) {
  if (['diagnostic', 'general'].includes(chunk.metadata.recordType) &&
      (chunk.metadata.recordType === 'diagnostic') === Array.isArray(chunk.metadata.symptoms) &&
      !(chunk.metadata.recordType === 'general' && Array.isArray(chunk.metadata.investigationSteps))) {
    return chunk.metadata.recordType === 'diagnostic';
  }
  return Boolean(chunk.metadata.symptoms || chunk.metadata.investigationSteps ||
    /database|auth|node|async|network|docker|websocket|cors|middleware|debugging/.test(chunk.category));
}

export function assembleRetrievedContext(retrieval, maxChars = 5000) {
  const sections = [];
  if (retrieval.generalContext) sections.push(`General knowledge (curated reference, not observed evidence):\n${retrieval.generalContext}`);
  if (retrieval.debuggingContext) sections.push(`Diagnostic hypotheses (curated reference, not confirmed for this repository):\n${retrieval.debuggingContext}`);
  return sections.join('\n\n').slice(0, maxChars);
}

export function attachRetrievedContext(basePrompt, retrieval, maxChars = 5000) {
  const contextText = assembleRetrievedContext(retrieval, maxChars);
  return contextText ? `${basePrompt}\n\nRetrieved Context:\n${contextText}` : basePrompt;
}
