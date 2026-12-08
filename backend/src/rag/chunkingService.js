import { createHash } from 'node:crypto';
import { validateCorpus, knowledgeFiles } from './knowledgeCorpus.js';

export const CHUNKING_VERSION = 'v1';
export const DEFAULT_CHUNK_OPTIONS = Object.freeze({ targetChars: 1200, maxChars: 2000 });
export const identifyRecordType = record => Array.isArray(record.symptoms) ? 'diagnostic' : 'general';
const hash = text => createHash('sha256').update(text).digest('hex');
const list = values => values.join('\n');

export function logicalSections(record) {
  if (identifyRecordType(record) === 'general') return [{ sectionType: 'content', text: record.content }];
  return [
    { sectionType: 'symptoms-causes', text: `Symptoms:\n${list(record.symptoms)}\nCommon Causes:\n${list(record.commonCauses)}` },
    { sectionType: 'investigation-evidence', text: `Investigation Steps:\n${list(record.investigationSteps)}\nTypical Evidence:\n${record.typicalEvidence}` },
    { sectionType: 'fix-search', text: `Typical Fix:\n${record.typicalFix}\nCode Search Hints:\n${list(record.codeSearchHints)}` }
  ];
}

// Base64url is reversible and cannot contain the namespace separator, even for colon-bearing IDs.
export const chunkId = (parentId, sectionType, index) => `${Buffer.from(parentId, 'utf8').toString('base64url')}::${CHUNKING_VERSION}::${sectionType}::${index}`;

// Lossless contiguous slices. Prefer paragraph / line boundaries outside fenced code,
// then whitespace. A single oversized token or code block must ultimately be split.
export function splitSection(text, targetChars, maxChars) {
  if (!Number.isInteger(targetChars) || !Number.isInteger(maxChars) || targetChars < 1 || maxChars < targetChars) throw new Error('Invalid section limits');
  const boundaries = [];
  const paragraphBoundaries = [];
  let fence = null;
  let offset = 0;
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) || []) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (!fence && marker) fence = marker[1];
    else if (fence && marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
    offset += line.length;
    if (!fence && !/^\s*#{1,6}\s/.test(line)) boundaries.push(offset);
    if (!fence && (!line.trim() || marker)) paragraphBoundaries.push(offset);
  }
  const pieces = [];
  let start = 0;
  while (start < text.length) {
    if (text.length - start <= maxChars) { pieces.push(text.slice(start)); break; }
    const paragraphs = paragraphBoundaries.filter(end => end > start && end <= start + targetChars);
    const preferred = boundaries.filter(end => end > start && end <= start + targetChars);
    const allowed = boundaries.filter(end => end > start && end <= start + maxChars);
    let end = paragraphs.at(-1) || preferred.at(-1) || allowed[0];
    if (!end) {
      end = start + targetChars;
      const whitespace = text.slice(start, end).search(/\s+\S*$/);
      if (whitespace > targetChars / 2) end = start + whitespace + 1;
      // Do not split a UTF-16 surrogate pair in the unavoidable fallback.
      if (/[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) end--;
      if (end <= start) end = start + maxChars;
    }
    pieces.push(text.slice(start, end)); start = end;
  }
  return pieces;
}

export function chunkRecord(record, source, options = {}) {
  const { targetChars, maxChars } = { ...DEFAULT_CHUNK_OPTIONS, ...options };
  if (!Number.isInteger(targetChars) || !Number.isInteger(maxChars) || targetChars < 128 || maxChars < targetChars) throw new Error('Chunk limits require integers: 128 <= targetChars <= maxChars');
  const recordType = identifyRecordType(record);
  // Very long titles are retained in the body instead of consuming every chunk's budget.
  const repeatedTitle = record.title.length < Math.floor(targetChars / 3) ? record.title : 'Knowledge reference';
  const header = `${recordType === 'diagnostic' ? 'Diagnostic hypothesis' : 'General reference'}: ${repeatedTitle}\n`;
  const sections = logicalSections(record);
  const preface = `Title: ${record.title}\nCategory: ${record.category}\n${recordType === 'general' ? `Topic: ${record.topic}\n` : ''}`;
  const suffix = `\nKeywords:\n${list(record.keywords)}`;
  const complete = preface + sections.map(section => section.text).join('\n') + suffix;
  const selected = header.length + complete.length <= targetChars
    ? [{ sectionType: 'record', text: complete }]
    : sections.map((section, index) => ({ ...section, text: (index === 0 ? preface : '') + section.text + (index === sections.length - 1 ? suffix : '') }));
  const chunks = selected.flatMap(section => splitSection(section.text, targetChars - header.length, maxChars - header.length)
    .map((body, sectionIndex) => {
      const chunk_text = header + body;
      return {
        id: chunkId(record.id, section.sectionType, sectionIndex), chunk_text,
        category: record.category, source,
        metadata: { ...structuredClone(record), parentRecordId: record.id, recordType,
          sectionType: section.sectionType, sectionIndex, chunkingVersion: CHUNKING_VERSION,
          contentHash: hash(chunk_text), bodyStart: header.length }
      };
    }));
  return chunks.map((chunk, chunkIndex) => ({ ...chunk, metadata: { ...chunk.metadata, chunkIndex, chunkCount: chunks.length } }));
}

export function chunkCorpus(sources, options = {}) {
  const report = validateCorpus(sources);
  if (report.errors.length) throw new Error(`Knowledge validation failed:\n${report.errors.join('\n')}`);
  const chunks = knowledgeFiles.flatMap(source => sources[source].flatMap(record => chunkRecord(record, source, options)));
  const ids = new Set();
  for (const chunk of chunks) {
    if (ids.has(chunk.id)) throw new Error(`Duplicate generated ID: ${chunk.id}`);
    ids.add(chunk.id);
  }
  return chunks;
}

export function chunkStatistics(chunks) {
  const lengths = chunks.map(chunk => chunk.chunk_text.length).sort((a, b) => a - b);
  const totalCharacters = lengths.reduce((sum, n) => sum + n, 0);
  return { chunkCount: lengths.length, min: lengths[0] || 0,
    median: lengths.length ? (lengths[Math.floor((lengths.length - 1) / 2)] + lengths[Math.floor(lengths.length / 2)]) / 2 : 0,
    average: lengths.length ? totalCharacters / lengths.length : 0,
    max: lengths.at(-1) || 0, totalCharacters };
}

export function createChunkManifest(chunks) {
  return chunks.map(chunk => ({ id: chunk.id, parentRecordId: chunk.metadata.parentRecordId,
    source: chunk.source, sectionType: chunk.metadata.sectionType, chunkIndex: chunk.metadata.chunkIndex,
    chunkCount: chunk.metadata.chunkCount, contentHash: chunk.metadata.contentHash,
    ...(chunk.metadata.metadataHash ? { metadataHash: chunk.metadata.metadataHash } : {}), length: chunk.chunk_text.length }))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function compareChunkManifests(previous, next) {
  const old = new Map(previous.map(entry => [entry.id, entry]));
  const current = new Map(next.map(entry => [entry.id, entry]));
  return { added: [...current.keys()].filter(id => !old.has(id)).sort(),
    removed: [...old.keys()].filter(id => !current.has(id)).sort(),
    changed: [...current.keys()].filter(id => old.has(id) && old.get(id).contentHash !== current.get(id).contentHash).sort(),
    contentChanged: [...current.keys()].filter(id => old.has(id) && old.get(id).contentHash !== current.get(id).contentHash).sort(),
    metadataOnlyChanged: [...current.keys()].filter(id => old.has(id) && old.get(id).contentHash === current.get(id).contentHash && old.get(id).metadataHash !== current.get(id).metadataHash).sort(),
    unchanged: [...current.keys()].filter(id => old.has(id) && old.get(id).contentHash === current.get(id).contentHash && old.get(id).metadataHash === current.get(id).metadataHash).sort() };
}
