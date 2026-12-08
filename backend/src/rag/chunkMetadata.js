import { createHash } from 'node:crypto';
import { logicalSections, chunkId, CHUNKING_VERSION } from './chunkingService.js';

export const METADATA_SCHEMA_VERSION = 'v1';
const digest = text => createHash('sha256').update(text).digest('hex');
const excluded = new Set(['metadataHash', 'contentHash', 'corpusIdentity', 'generatedAt', 'preparedAt', 'indexedAt']);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const validDate = value => nonempty(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

// JSON-only canonical representation: keys sort by UTF-16 order; arrays retain order.
export function canonicalSerialize(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalSerialize).join(',')}]`;
  if (value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalSerialize(value[key])}`).join(',')}}`;
  }
  throw new TypeError('Metadata must contain only finite JSON values');
}

export function metadataHash(metadata) {
  return digest(canonicalSerialize(Object.fromEntries(Object.entries(metadata).filter(([key]) => !excluded.has(key)))));
}

export function parentMetadata(metadata) {
  return structuredClone(Object.fromEntries(['id', 'title', 'topic', 'category', 'recordType', 'keywords',
    'applicability', 'sourceReferences', 'lastVerifiedAt', 'symptoms', 'commonCauses', 'investigationSteps',
    'typicalEvidence', 'typicalFix', 'codeSearchHints', 'content', 'supersedes']
    .filter(key => Object.hasOwn(metadata, key)).map(key => [key, metadata[key]])));
}

// Parent fields are contextual, never section-local ranking features. Section text
// is the intersection of this child's body with the structured section's range.
export function enrichChunkMetadata(chunks) {
  const groups = new Map(), offsets = new Map();
  for (const chunk of chunks) {
    const key = canonicalSerialize([chunk.metadata.parentRecordId, chunk.metadata.sectionType]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(chunk);
  }
  for (const group of groups.values()) {
    let offset = 0;
    for (const chunk of group.sort((a, b) => a.metadata.sectionIndex - b.metadata.sectionIndex)) {
      offsets.set(chunk.id, offset);
      offset += chunk.chunk_text.length - chunk.metadata.bodyStart;
    }
  }
  return chunks.map(chunk => {
    const m = structuredClone(chunk.metadata);
    const offset = offsets.get(chunk.id);
    const body = chunk.chunk_text.slice(m.bodyStart);
    let localText = body;
    if (m.sectionType !== 'record') {
      const sections = logicalSections(m);
      const section = sections.find(s => s.sectionType === m.sectionType);
      if (!section) throw new Error(`Unknown section: ${m.sectionType}`);
      const preface = `Title: ${m.title}\nCategory: ${m.category}\n${m.recordType === 'general' ? `Topic: ${m.topic}\n` : ''}`;
      const start = sections[0].sectionType === m.sectionType ? preface.length : 0;
      const end = start + section.text.length;
      localText = body.slice(Math.max(0, Math.min(body.length, start - offset)), Math.max(0, Math.min(body.length, end - offset)));
    }
    m.metadataSchemaVersion = METADATA_SCHEMA_VERSION;
    m.sourceFile = chunk.source;
    m.searchable = {
      parent: { id: m.id, title: m.title, category: m.category, recordType: m.recordType,
        keywords: structuredClone(m.keywords), technology: m.applicability.technology,
        versionScope: m.applicability.versionScope },
      section: { text: localText, terms: [...new Set(localText.match(/\S+/gu) || [])] }
    };
    m.metadataHash = metadataHash(m);
    const enriched = { ...chunk, metadata: m };
    validateChunkMetadata(enriched);
    return enriched;
  });
}

export function validateChunkMetadata(chunk) {
  const m = chunk?.metadata;
  const fail = detail => { throw new Error(`Invalid chunk metadata (${chunk?.id || 'no id'}): ${detail}`); };
  if (!m || typeof m !== 'object' || Array.isArray(m)) fail('expected object');
  for (const key of ['id', 'parentRecordId', 'title', 'category', 'sectionType', 'lastVerifiedAt']) if (!nonempty(m[key])) fail(`${key} required`);
  if (m.id !== m.parentRecordId || m.category !== chunk.category) fail('parent identity/category mismatch');
  if (!['general', 'diagnostic'].includes(m.recordType)) fail('invalid recordType');
  if ((m.recordType === 'diagnostic') !== Array.isArray(m.symptoms)) fail('recordType contradicts parent fields');
  if (m.recordType === 'diagnostic') {
    for (const key of ['symptoms', 'commonCauses', 'investigationSteps', 'codeSearchHints']) if (!Array.isArray(m[key]) || !m[key].length || !m[key].every(nonempty)) fail(`invalid diagnostic ${key}`);
    if (!nonempty(m.typicalEvidence) || !nonempty(m.typicalFix)) fail('diagnostic evidence and fix required');
  } else if (!nonempty(m.content) || !nonempty(m.topic) || Array.isArray(m.investigationSteps)) fail('invalid general record');
  if (!Array.isArray(m.keywords) || !m.keywords.length || !m.keywords.every(nonempty)) fail('keywords required');
  if (!nonempty(m.applicability?.technology) || !nonempty(m.applicability?.versionScope)) fail('applicability required');
  if (!Array.isArray(m.sourceReferences) || !m.sourceReferences.length) fail('provenance required');
  for (const reference of m.sourceReferences) {
    if (!reference || !['title', 'publisher', 'section', 'version'].every(key => nonempty(reference[key])) || !validDate(reference.verifiedAt)) fail('invalid provenance');
    if (reference.path) {
      if (!nonempty(reference.path) || reference.path.includes('..') || /^(\/|\\|[a-z]:)/i.test(reference.path) || !/^[a-f0-9]{40}$/.test(reference.commit || '')) fail('invalid repository provenance');
    } else {
      try { if (!['http:', 'https:'].includes(new URL(reference.url).protocol)) fail('invalid source URL'); }
      catch { fail('invalid source URL'); }
    }
  }
  if (!validDate(m.lastVerifiedAt)) fail('invalid verification date');
  for (const key of ['sectionIndex', 'chunkIndex', 'bodyStart']) if (!Number.isInteger(m[key]) || m[key] < 0) fail(`invalid ${key}`);
  if (!Number.isInteger(m.chunkCount) || m.chunkCount <= m.chunkIndex) fail('invalid chunkCount');
  const sections = m.recordType === 'general' ? ['record', 'content'] : ['record', 'symptoms-causes', 'investigation-evidence', 'fix-search'];
  if (!sections.includes(m.sectionType)) fail('invalid sectionType');
  if (m.chunkingVersion !== CHUNKING_VERSION || m.metadataSchemaVersion !== METADATA_SCHEMA_VERSION) fail('unsupported version');
  if (chunk.id !== chunkId(m.parentRecordId, m.sectionType, m.sectionIndex)) fail('chunk ID disagrees with parent/section');
  if (!nonempty(chunk.source) || m.sourceFile !== chunk.source || !nonempty(chunk.chunk_text) || m.bodyStart > chunk.chunk_text.length) fail('source/text/bodyStart required');
  if (m.contentHash !== digest(chunk.chunk_text)) fail('contentHash mismatch');
  if (!nonempty(m.searchable?.section?.text) && m.searchable?.section?.text !== '') fail('searchable section text required');
  if (!Array.isArray(m.searchable.section.terms) || !m.searchable.section.terms.every(nonempty)) fail('invalid section terms');
  const parent = m.searchable.parent;
  if (!parent || parent.id !== m.id || parent.title !== m.title || parent.category !== m.category || parent.recordType !== m.recordType || parent.technology !== m.applicability.technology || parent.versionScope !== m.applicability.versionScope || canonicalSerialize(parent.keywords) !== canonicalSerialize(m.keywords)) fail('searchable parent mismatch');
  if (m.metadataHash !== metadataHash(m)) fail('metadataHash mismatch');
  if (m.corpusIdentity !== undefined && !/^[a-f0-9]{64}$/.test(m.corpusIdentity)) fail('invalid corpusIdentity');
  return true;
}
