import {projectContextEvidence} from '../rag/contextPersistenceProjection.js';
import {sanitizeOutput} from '../utils/credentials.js';

export function redactPersistedValue(value,credentials={}) {
  if(typeof value==='string')return sanitizeOutput(value,credentials)
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/=._-]+/gi,'[REDACTED_AUTHORIZATION]')
    .replace(/postgres(?:ql)?:\/\/[^\s"'\\]+/gi,'[REDACTED_CONNECTION]')
    .replace(/(https?:\/\/)[^\s/:]+:[^\s/@]+@/gi,'$1[REDACTED]@');
  if(Array.isArray(value))return value.map(v=>redactPersistedValue(v,credentials));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!/^(__proto__|authorization|apiKey|password|userCredentials|systemPrompt|messages|payload)$/i.test(key)).map(([k,v])=>[k,redactPersistedValue(v,credentials)]));
  return value;
}
export async function persistRagInteraction({investigationId,userId,userMessage,assistantResult,redactionCredentials={}},database) {
  if(!userId||!assistantResult.metadata?.ragV2?.requestId)throw Object.assign(new Error('Authenticated RAG request identity required'),{status:403});
  const meta=assistantResult.metadata,assembly=meta.contextAssembly,requestId=meta.ragV2.requestId;
  if(!assembly||assembly.corpusIdentity!==meta.ragV2.corpusIdentity)throw new Error('Persistence corpus mismatch');
  const safe=value=>redactPersistedValue(value,redactionCredentials);
  return database.transaction(async query=>{
    let id=investigationId;
    if(id){
      const owned=(await query('SELECT user_id FROM investigations WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!owned||owned.user_id!==userId)throw Object.assign(new Error('Investigation access denied'),{status:403});
    }else id=(await query('INSERT INTO investigations (user_id,title) VALUES ($1,$2) RETURNING id',[userId,safe(userMessage.slice(0,60))])).rows[0].id;
    await query('INSERT INTO messages (investigation_id,role,content) VALUES ($1,$2,$3)',[id,'user',safe(userMessage)]);
    const messageId=(await query('INSERT INTO messages (investigation_id,role,content,provider,model) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [id,'assistant',safe(assistantResult.answer),meta.provider||null,meta.model||null])).rows[0].id;
    const records=projectContextEvidence(assembly);
    for(const record of records)await query('INSERT INTO evidence (investigation_id,source,content,metadata) VALUES ($1,$2,$3,$4::jsonb)',
      [id,record.source,safe(record.content),JSON.stringify(safe({...record.metadata,requestId,messageId,embeddingIdentity:meta.ragV2.embeddingIdentity||null,redactionApplied:safe(record.content)!==record.content}))]);
    const turn=safe({schemaVersion:1,requestId,messageId,ragV2:meta.ragV2,provider:meta.provider,
      retrieval:meta.retrieval,responseSource:meta.responseSource,localAnswer:meta.localAnswer,contextStatus:assembly.contextStatus,relevanceStatus:assembly.relevanceStatus,
      corpusIdentity:assembly.corpusIdentity,citationMap:assembly.citationMap,
      citationValidation:meta.finalContextCitationValidation||meta.contextCitationValidation,
      contextFound:assembly.contextFound,knowledgeContextFound:assembly.knowledgeContextFound});
    await query('INSERT INTO evidence (investigation_id,source,content,metadata) VALUES ($1,$2,$3,$4::jsonb)',[id,'rag_v2_turn','RAG 2.0 request provenance',JSON.stringify(turn)]);
    const integer=value=>Number.isFinite(value)&&value>=0?Math.min(2147483647,Math.floor(value)):0;
    await query('INSERT INTO usage_metadata (investigation_id,provider,model,input_tokens,output_tokens,tool_calls,rag_chunks,latency_ms,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id,meta.provider||null,meta.model||null,integer(meta.usage?.inputTokens),integer(meta.usage?.outputTokens),integer(meta.toolCallsUsed),records.length,integer(meta.totalMs),meta.provider==='fallback'?'degraded':'success']);
    await query('UPDATE investigations SET updated_at=NOW() WHERE id=$1',[id]);
    return {investigationId:id,messageId,requestId};
  });
}
export function hydrateRagMessages(messages,evidence) {
  return messages.map(message=>{
    const turn=evidence.find(e=>e.source==='rag_v2_turn'&&e.metadata?.messageId===message.id)?.metadata;
    if(!turn)return message; // Historical messages retain their original shape.
    const units=evidence.filter(e=>e.source!=='rag_v2_turn'&&e.metadata?.messageId===message.id&&e.metadata?.requestId===turn.requestId)
      .map(e=>({id:e.metadata.provenance.chunkId||e.metadata.provenance.evidenceId,label:e.metadata.citation,text:e.content,
        evidenceType:e.metadata.evidenceType,redactionApplied:e.metadata.redactionApplied===true,provenance:e.metadata.provenance,source:e.metadata.provenance.sourceFile||e.metadata.provenance.source,origin:e.metadata.provenance.origin}));
    return {...message,metadata:{provider:turn.provider,ragV2:turn.ragV2,retrieval:turn.retrieval,responseSource:turn.responseSource,localAnswer:turn.localAnswer,contextFound:turn.knowledgeContextFound,
      contextAssembly:{selectedContextUnits:units,citationMap:turn.citationMap,contextStatus:turn.contextStatus,relevanceStatus:turn.relevanceStatus,corpusIdentity:turn.corpusIdentity},
      finalContextCitationValidation:turn.citationValidation}};
  });
}
