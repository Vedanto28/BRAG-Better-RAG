import {readFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {chunkRecord,createChunkManifest,CHUNKING_VERSION,DEFAULT_CHUNK_OPTIONS} from './chunkingService.js';
import {enrichChunkMetadata,METADATA_SCHEMA_VERSION} from './chunkMetadata.js';
import {buildRetrievalSnapshot,sha256,deepFreeze} from './retrievalSnapshot.js';
import {loadKnowledgeCorpus,knowledgeFiles,defaultDataDir} from './knowledgeCorpus.js';
import {tokenizeTechnical} from './lexicalRetrieval.js';
import {formatKnowledgeEntry} from '../services/retrievalContract.js';
import {answerSourceText} from './answerSource.js';
import {ANSWER_POLICY_VERSION,ANSWER_FACETS} from './answerConcepts.js';
const releases=new WeakSet();
export const releaseDirectory=fileURLToPath(new URL('../data/knowledge-v2/',import.meta.url));
export const ANSWER_INTENTS=Object.freeze(['definition','concept','comparison','implementation','configuration','troubleshooting','architecture']);
export const KNOWLEDGE_TYPES=Object.freeze([...ANSWER_INTENTS,'faq','best-practice','code-example','project-specific']);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const nonempty=value=>typeof value==='string'&&Boolean(value.trim());
const date=value=>nonempty(value)&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const unsafe=text=>typeof text!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]|<\s*script\b|javascript\s*:/i.test(text);
export const normalizeQuestion=q=>String(q).normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ').replace(/[?!.]+$/,'').trim();

// Lossless candidate blocking: zero-intersection pairs cannot reach positive
// Jaccard, and min(size)/max(size) is an upper bound. No qualifying pair is lost.
export function reviewDuplicateKnowledge(records,{threshold=.65}={}){
  if(!Number.isFinite(threshold)||threshold<=0||threshold>1)throw new Error('Invalid duplicate threshold');
  const body=r=>Array.isArray(r.symptoms)?formatKnowledgeEntry(r):r.content||'';
  const tokens=records.map(r=>new Set(tokenizeTechnical(body(r)))),postings=new Map(),exact=new Map(),duplicates=[],near=[];let comparisons=0;
  records.forEach((r,i)=>{
    const content=body(r).normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase(),hash=sha256(content);
    if(exact.has(hash))duplicates.push([records[exact.get(hash)].id,r.id]);else exact.set(hash,i);
    const candidates=new Set();for(const term of tokens[i])for(const index of postings.get(term)||[])candidates.add(index);
    for(const j of candidates){const a=tokens[j],b=tokens[i];if(Math.min(a.size,b.size)/Math.max(1,a.size,b.size)<threshold)continue;
      comparisons++;const intersection=[...a].filter(t=>b.has(t)).length,score=intersection/(a.size+b.size-intersection||1);
      if(score>=threshold&&records[j].id!==r.id)near.push({ids:[records[j].id,r.id],jaccard:score});
    }
    for(const term of tokens[i]){if(!postings.has(term))postings.set(term,[]);postings.get(term).push(i);}
  });
  return {exact:duplicates,near,comparisons,totalPairs:records.length*(records.length-1)/2,threshold};
}
export function validateReleaseRecords(records,sources){
  const seen=new Set();
  for(const r of records){
    if(!r||!nonempty(r.id)||seen.has(r.id))throw new Error('Duplicate or invalid knowledge ID');seen.add(r.id);
    if(![r.title,r.category,r.topic,r.content,r.applicability?.technology,r.applicability?.versionScope].every(nonempty)||!date(r.lastVerifiedAt)||!KNOWLEDGE_TYPES.includes(r.knowledgeType)||unsafe(r.content))throw new Error(`Invalid governed record: ${r.id}`);
    if(!Array.isArray(r.keywords)||!r.keywords.length||!r.keywords.every(nonempty)||!Array.isArray(r.sourceReferences)||!r.sourceReferences.length)throw new Error('Missing knowledge provenance');
    for(const ref of r.sourceReferences){const source=sources.find(s=>s.id===ref.reviewId);
      if(!source||source.status!=='reviewed'||!date(source.reviewedAt)||!nonempty(source.reviewNotes)||!nonempty(source.reusePolicy)||source.url!==ref.url||!nonempty(ref.section)||!nonempty(ref.version)||ref.verifiedAt!==source.reviewedAt)throw new Error('Unreviewed or mismatched source');
      const url=new URL(ref.url);if(url.protocol!=='https:'||url.username||url.password)throw new Error('Unsafe source protocol');
    }
  }
}
export function validateQuestionAnswers(answers,records){
  const byId=new Map(records.map(r=>[r.id,r])),ids=new Set(),questions=new Map(),conflicts=[];
  for(const a of answers){
    if(!a||!nonempty(a.id)||ids.has(a.id))throw new Error('Duplicate answer ID');ids.add(a.id);
    if(!ANSWER_INTENTS.includes(a.intent)||!nonempty(a.question)||!Array.isArray(a.variations)||a.variations.length<1||!a.variations.every(nonempty)||!Array.isArray(a.refs)||!a.refs.length||!Array.isArray(a.topicAnchors)||!a.topicAnchors.length||!a.topicAnchors.every(nonempty)||!Number.isInteger(a.answerVersion)||a.answerVersion<1)throw new Error('Invalid question-answer schema');
    if(!Array.isArray(a.technologies)||!a.technologies.length||!a.technologies.every(nonempty)||!Array.isArray(a.versions)||!a.versions.every(nonempty)||
      (a.supportedIntents&&(!Array.isArray(a.supportedIntents)||!a.supportedIntents.length||!a.supportedIntents.every(i=>ANSWER_INTENTS.includes(i))))||
      [a.question,...a.variations].some(unsafe)||!Array.isArray(a.relatedQuestions)||a.relatedQuestions.some(id=>!answers.some(other=>other.id===id)))throw new Error('Invalid answer applicability or references');
    const unique=new Set([a.question,...a.variations].map(normalizeQuestion));if(unique.size!==a.variations.length+1)throw new Error('Trivial duplicate question variations');
    if(a.concepts&&(!Array.isArray(a.concepts)||!a.concepts.length||a.concepts.some(c=>!nonempty(c.id)||!Array.isArray(c.aliases)||!c.aliases.length||!c.aliases.every(nonempty))))throw new Error('Invalid governed concepts');
    if(a.facetRefs){
      if(typeof a.facetRefs!=='object'||Array.isArray(a.facetRefs)||!Object.keys(a.facetRefs).length)throw new Error('Invalid answer facets');
      for(const [facet,indices]of Object.entries(a.facetRefs))if(!ANSWER_FACETS.includes(facet)||!Array.isArray(indices)||!indices.length||indices.some(i=>!Number.isInteger(i)||i<0||i>=a.refs.length))throw new Error('Invalid facet source references');
    }
    for(const ref of a.refs){let value;try{value=answerSourceText(byId.get(ref.parentRecordId),ref);}catch{throw new Error('Broken or stale answer source span');}
      if(sha256(value)!==ref.contentHash||!Number.isInteger(ref.start)||!Number.isInteger(ref.end)||ref.start<0||ref.end>value.length||ref.end<=ref.start)throw new Error('Broken or stale answer source span');
    }
    if(a.detailedRefs||a.codeRefs)for(const ref of [...(a.detailedRefs||[]),...(a.codeRefs||[])]){
      let value;try{value=answerSourceText(byId.get(ref.parentRecordId),ref);}catch{throw new Error('Invalid optional answer span');}if(ref.contentHash!==sha256(value)||!Number.isInteger(ref.start)||!Number.isInteger(ref.end)||ref.start<0||ref.end>value.length||ref.end<=ref.start)throw new Error('Invalid optional answer span');
    }
    for(const question of unique){const key=normalizeQuestion(question)+'|'+a.intent+'|'+JSON.stringify(a.versions||[]),prior=questions.get(key);
      if(prior&&sha256(prior.refs)!==sha256(a.refs))conflicts.push({questionKey:sha256(key),answerIds:[prior.id,a.id]});else questions.set(key,a);
    }
  }
  return {conflicts};
}
export function prepareKnowledgeRelease({records,answers,sources,legacy,version='phase4-v1',options=DEFAULT_CHUNK_OPTIONS}){
  if(Object.keys(options).some(key=>!Object.hasOwn(DEFAULT_CHUNK_OPTIONS,key)))throw new Error('Unknown local chunking option');
  const started=performance.now();validateReleaseRecords(records,sources);
  const all=[...legacy.records,...records],seen=new Set();for(const r of all){if(seen.has(r.id))throw new Error('Cross-domain or legacy duplicate ID');seen.add(r.id);}
  const qa=validateQuestionAnswers(answers,all),validationMs=performance.now()-started,duplicateStart=performance.now(),duplicates=reviewDuplicateKnowledge(all),duplicateMs=performance.now()-duplicateStart;
  const linked=new Set(answers.flatMap(a=>a.refs.map(ref=>ref.parentRecordId)));
  if(records.some(r=>!linked.has(r.id)))throw new Error('New knowledge record lacks an answer link');
  if(duplicates.exact.length)throw new Error('Exact duplicate knowledge requires review');
  const chunkStart=performance.now(),raw=all.flatMap(r=>chunkRecord(r,legacy.sourceFor.get(r.id)||`knowledge-v2/domains/${r.domain}.json`,options)),chunkingMs=performance.now()-chunkStart;
  const metadataStart=performance.now(),chunks=enrichChunkMetadata(raw),metadataMs=performance.now()-metadataStart;
  const manifest=createChunkManifest(chunks),effectiveOptions={...DEFAULT_CHUNK_OPTIONS,...options};
  const identity=sha256({chunkingVersion:CHUNKING_VERSION,metadataSchemaVersion:METADATA_SCHEMA_VERSION,options:effectiveOptions,chunks:manifest.map(({id,contentHash,metadataHash})=>({id,contentHash,metadataHash}))});
  const snapshotStart=performance.now(),snapshot=buildRetrievalSnapshot({corpusIdentity:identity,chunkingVersion:CHUNKING_VERSION,metadataSchemaVersion:METADATA_SCHEMA_VERSION,options:effectiveOptions,manifest,chunks:chunks.map(c=>({...c,metadata:{...c.metadata,corpusIdentity:identity}}))});
  const snapshotMs=performance.now()-snapshotStart;
  const releaseIdentity=sha256({version,corpusIdentity:identity,answers,sources,policyVersion:ANSWER_POLICY_VERSION});
  const owned=deepFreeze(structuredClone({records:all,answers,sources})),byId=new Map(owned.records.map(r=>[r.id,r]));
  const release=Object.freeze({version,releaseIdentity,corpusIdentity:identity,snapshot,...owned,getRecord:id=>byId.get(id),vectorGeneration:null,
    report:deepFreeze({parentCount:all.length,newParents:records.length,legacyParents:legacy.records.length,chunkCount:chunks.length,answers:answers.length,questionVariations:answers.reduce((n,a)=>n+1+a.variations.length,0),sourceReviews:sources.filter(s=>s.status==='reviewed').length,quarantinedSources:sources.filter(s=>s.status!=='reviewed').length,duplicates,conflicts:qa.conflicts,preparationMs:performance.now()-started,timings:{validationMs,duplicateMs,chunkingMs,metadataMs,snapshotAndLexicalIndexMs:snapshotMs}})});
  releases.add(release);return release;
}
export function assertKnowledgeRelease(release){if(!releases.has(release))throw new Error('Validated local knowledge release required');return release;}
export async function loadKnowledgeRelease({directory=releaseDirectory}={}){
  const root=await realpath(directory),manifest=JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8'));
  if(manifest.schemaVersion!==1||!nonempty(manifest.releaseVersion)||!Array.isArray(manifest.domains)||!manifest.domains.length||new Set(manifest.domains.map(d=>d.id)).size!==manifest.domains.length)throw new Error('Invalid knowledge manifest');
  const read=async entry=>{
    if(!entry||!nonempty(entry.path)||entry.path.includes('..')||path.isAbsolute(entry.path)||!entry.path.endsWith('.json')||!/^[-\w/]+\.json$/.test(entry.path))throw new Error('Invalid manifest path');
    const file=await realpath(path.join(root,entry.path)),relative=path.relative(root,file);if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('Manifest path escapes release');
    const bytes=await readFile(file);if(digest(bytes)!==entry.sha256)throw new Error('Manifest file hash mismatch');return JSON.parse(bytes.toString('utf8'));
  };
  const sources=await read(manifest.sources),answers=await read(manifest.answers),records=[];
  for(const domain of manifest.domains){const entries=await read(domain);if(domain.path!==`domains/${domain.id}.json`)throw new Error('Manifest domain source path mismatch');if(!Array.isArray(entries)||entries.some(r=>r.domain!==domain.id))throw new Error('Manifest domain mismatch');records.push(...entries);}
  if(manifest.legacy?.commit!=='c8217b2ffe90e8bae4908ea1c9301d337d34f00d'||knowledgeFiles.some(file=>!manifest.legacy.files?.[file]))throw new Error('Unpinned legacy baseline');
  // Git may check legacy JSON out with CRLF on Windows. Pin the committed LF
  // representation without rewriting the user's original files.
  for(const file of knowledgeFiles)if(digest((await readFile(path.join(defaultDataDir,file),'utf8')).replace(/\r\n/g,'\n'))!==manifest.legacy.files[file])throw new Error('Legacy baseline drift');
  const {sources:old}=await loadKnowledgeCorpus(),sourceFor=new Map(),legacyRecords=[];
  for(const [file,entries]of Object.entries(old))for(const record of entries){sourceFor.set(record.id,file);legacyRecords.push(record);}
  return prepareKnowledgeRelease({records,answers,sources,legacy:{records:legacyRecords,sourceFor},version:manifest.releaseVersion});
}
export function createKnowledgeReleaseLoader(options){let loaded;return()=>loaded||=(loadKnowledgeRelease(options).catch(error=>{loaded=undefined;throw error;}));}
