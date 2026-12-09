import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { formatKnowledgeEntry } from '../services/retrievalContract.js';

export const knowledgeFiles = ['backendKnowledgeBase.json', 'debuggingKnowledgeBase.json', 'knowledgeBase.json'];
export const defaultDataDir = fileURLToPath(new URL('../data/', import.meta.url));
const text = value => typeof value === 'string' && value.trim().length > 0;
const date = value => text(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export function validateCorpus(sources) {
  const errors = [], warnings = [], ids = new Map(), entries = [];
  for (const filename of knowledgeFiles) {
    const records = sources[filename];
    if (!Array.isArray(records) || !records.length) { errors.push(`${filename}: expected non-empty array`); continue; }
    records.forEach((entry, index) => {
      const label = `${filename}[${index}] (${entry?.id || 'no id'})`;
      const fail = message => errors.push(`${label}: ${message}`);
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { fail('expected record object'); return; }
      const diagnostic = filename !== 'knowledgeBase.json';
      const required = ['id', 'title', 'category', diagnostic ? 'typicalEvidence' : 'topic', diagnostic ? 'typicalFix' : 'content'];
      for (const field of required) if (!text(entry[field])) fail(`${field}: expected non-empty string`);
      for (const field of ['keywords', ...(diagnostic ? ['symptoms', 'commonCauses', 'investigationSteps', 'codeSearchHints'] : [])]) {
        if (!Array.isArray(entry[field]) || !entry[field].length || !entry[field].every(text)) fail(`${field}: expected non-empty string array`);
      }
      if (ids.has(entry.id)) fail(`duplicate ID also in ${ids.get(entry.id)}`);
      ids.set(entry.id, label);
      if (!text(entry.applicability?.technology) || !text(entry.applicability?.versionScope)) fail('applicability: technology and versionScope required');
      if (!date(entry.lastVerifiedAt)) fail('lastVerifiedAt: expected real YYYY-MM-DD date');
      if (!Array.isArray(entry.sourceReferences) || !entry.sourceReferences.length) fail('sourceReferences: at least one reference required');
      else for (const source of entry.sourceReferences) {
        if (!source || !['title', 'publisher', 'section', 'version'].every(key => text(source[key])) || !date(source.verifiedAt)) { fail('sourceReferences: invalid reference metadata'); continue; }
        if (source.path) {
          if (!/^[a-f0-9]{40}$/.test(source.commit || '') || !text(source.path) || source.path.includes('..') || path.isAbsolute(source.path)) fail('sourceReferences: repository path and full commit required');
        } else {
          try { if (!['http:', 'https:'].includes(new URL(source.url).protocol)) throw new Error(); }
          catch { fail('sourceReferences: expected HTTP(S) URL'); }
        }
      }
      if (entry.category === 'BRAG Project') {
        if (!Array.isArray(entry.sourceReferences) || !entry.sourceReferences.some(source => source?.path && source?.commit)) fail('BRAG record requires repository provenance');
        if (/lack of persistent databases|no vector embeddings|rather than complex vector embeddings|only static keyword/i.test(entry.content || '')) fail('stale BRAG architecture assertion');
      }
      entries.push({ label, entry });
    });
  }
  const words = entry => new Set(formatKnowledgeEntry(entry).toLowerCase().match(/[a-z0-9]+/g) || []);
  const tokenSets = entries.map(({entry}) => words(entry));
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const a = tokenSets[i], b = tokenSets[j];
    const intersection = [...a].filter(word => b.has(word)).length;
    const similarity = intersection / new Set([...a, ...b]).size;
    if (similarity >= 0.65) warnings.push(`Content overlap ${Math.round(similarity * 100)}%: ${entries[i].label} / ${entries[j].label}`);
  }
  return { errors, warnings, count: entries.length, uniqueIds: ids.size };
}

export async function loadKnowledgeCorpus(dataDir = defaultDataDir) {
  const sources = {};
  for (const filename of knowledgeFiles) {
    try { sources[filename] = JSON.parse(await readFile(path.join(dataDir, filename), 'utf8')); }
    catch (error) { throw new Error(`${filename}: cannot read or parse JSON (${error.name})`); }
  }
  const report = validateCorpus(sources);
  if (report.errors.length) throw new Error(`Knowledge validation failed:\n${report.errors.join('\n')}`);
  return { sources, report };
}

export async function prepareKnowledgeIngestion(dataDir = defaultDataDir) {
  const { sources } = await loadKnowledgeCorpus(dataDir);
  return knowledgeFiles.flatMap(source => sources[source].map(metadata => ({
    id: metadata.id, category: metadata.category, source,
    text: formatKnowledgeEntry(metadata), metadata
  })));
}
