import {BYTE_TOKEN_COUNTER} from '../rag/tokenBudget.js';
// Exact model keys only. Configurable providers/models do not inherit family-wide limits.
const openaiSource='https://developers.openai.com/api/docs/models/gpt-4o-mini';
export const REVIEWED_MODEL_BUDGETS=Object.freeze({
  'gpt-4o-mini':Object.freeze({contextTokens:128000,inputTokens:128000,outputTokens:16384,source:openaiSource}),
  'gpt-4o-mini-2024-07-18':Object.freeze({contextTokens:128000,inputTokens:128000,outputTokens:16384,source:openaiSource})
  ,'gemini-3.8-flash':Object.freeze({inputTokens:1048576,outputTokens:65536,source:'https://aistudio.google.com/docs/models/gemini-3.8-flash'})
  ,'qwen/qwen3.8-27b':Object.freeze({contextTokens:131072,inputTokens:131072,outputTokens:16384,source:'https://console.groq.com/docs/model/qwen/qwen3.8-27b'})
});
export function resolveProviderBudget({name,spec},{policies={},counter=BYTE_TOKEN_COUNTER}={}) {
  const model=spec.model||(name==='gemini'?'gemini-2.5-flash':null);
  // The official Gemini notice reports server-side model replacement with breaking changes.
  // Do not apply old window/request assumptions to a silently substituted model.
  const policy=policies[`${name}:${model}`]||REVIEWED_MODEL_BUDGETS[model];
  if(!policy||!model)throw new Error('provider_model_budget_unverified');
  if(![policy.inputTokens,policy.outputTokens].every(v=>Number.isInteger(v)&&v>0)||
    (policy.contextTokens!==undefined&&(!Number.isInteger(policy.contextTokens)||policy.contextTokens<1))||!/^https:\/\//.test(policy.source||''))throw new Error('invalid_model_budget_policy');
  const outputLimit=policy.outputTokens;
  return Object.freeze({provider:name,model,policy:Object.freeze({...policy}),counter,
    limits:{modelTokens:Math.min(16384,policy.contextTokens||policy.inputTokens),overheadTokens:256},
    assertRequest(body){
      if(body.model!==model)throw new Error('generation_model_mismatch');
      const serialized=JSON.stringify(body),input=Math.ceil(counter.count(serialized))+256;
      const output=body.max_tokens??body.generationConfig?.maxOutputTokens;
      if(!Number.isFinite(input)||input<1||!Number.isInteger(output)||output<1||output>outputLimit||input>policy.inputTokens||
        input+output>Math.min(16384,policy.contextTokens||policy.inputTokens)||serialized.length>24000)throw new Error('serialized_generation_budget_exceeded');
      return {provider:name,model,inputEstimate:input,outputReserve:output,method:counter.name,exact:counter.exact===true,source:policy.source};
    }});
}
