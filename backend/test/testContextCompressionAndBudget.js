import test from 'node:test';
import assert from 'node:assert/strict';
import { compressContextText,extractSourceUnits } from '../src/rag/contextCompressor.js';
import { createTokenBudget } from '../src/rag/tokenBudget.js';
test('compression is extractive with documented UTF-16 spans, including Unicode',()=>{
  const text='Unrelated introductory paragraph.\n\nInspect pg_stat_activity for pool exhaustion 🧭.\n\nUnrelated final paragraph.';
  const result=compressContextText(text,{query:'pg_stat_activity',fits:t=>t.length<70});
  assert.ok(result.compressed);assert.ok(result.text.includes('🧭'));
  assert.equal(result.text,result.spans.map(s=>text.slice(s.start,s.end)).join('\n'));
  assert.ok(result.spans.every(s=>s.end>s.start));
});
test('investigation fields and wrapped sentences remain complete atomic units',()=>{
  const text='Investigation Steps:\nInspect pg_stat_activity and active connections.\nCheck client.release() inside finally.\nTypical Evidence:\nDo not assume every timeout is a leak.';
  const units=extractSourceUnits(text);
  assert.equal(units.length,2);
  const result=compressContextText(text,{query:'pg_stat_activity',fits:t=>t.length<100});
  assert.ok(!result.text.includes('Inspect pg_stat_activity')); // complete steps field cannot fit with qualifier
  const wrapped='A sentence continues across\na physical line without punctuation until here.';
  assert.equal(extractSourceUnits(wrapped).length,1);
  assert.equal(compressContextText(wrapped,{query:'sentence',fits:t=>t.length<30}).text,'');
});
test('code blocks are not cut and qualification loss causes omission rather than a stronger claim',()=>{
  const code='```js\nconst result = jwt.verify(token, key);\n```\n';
  assert.equal(extractSourceUnits(code).length,1);
  assert.equal(compressContextText(code,{query:'jwt.verify',fits:t=>t.length<30}).text,'');
  assert.equal(compressContextText('```js\njwt.verify(token, key);',{query:'jwt.verify'}).text,'');
  const text='Retry the operation.\n\nOnly retry when the operation is idempotent; never retry arbitrary writes.';
  const result=compressContextText(text,{query:'Retry',fits:t=>t.length<30});
  assert.equal(result.text,'');assert.equal(result.reason,'qualifications_over_budget');
});
test('diagnosis-only compression excludes complete remediation fields and does not paraphrase',()=>{
  const text='Symptoms:\nPool timeout.\nTypical Fix:\nAlways release clients.\nCode Search Hints:\nclient.release()';
  const result=compressContextText(text,{query:'Pool timeout',diagnosisOnly:true});
  assert.ok(result.text.includes('Pool timeout'));assert.ok(!result.text.includes('release'));
  assert.equal(compressContextText(text,{query:'timeout',enabled:false,fits:()=>false}).text,'');
});
test('budget includes instructions, history, query, tool schema, labels and reserved output',()=>{
  const budget=createTokenBudget({systemInstructions:'policy',query:'question',history:[{role:'assistant',content:'history'}],tools:[{name:'fixture'}]});
  const initial=budget.assess(),included=budget.assess('[R1] citation and text');
  assert.ok(included.inputTokens>initial.inputTokens);assert.equal(included.exact,false);assert.match(included.method,/estimate/);
  assert.equal(included.unusedModelTokens,included.limits.modelTokens-included.inputTokens-included.reservedOutputTokens);
  assert.ok(createTokenBudget({query:'question',limits:{modelTokens:10}}).assess().fits===false);
});
test('injected model counter boundaries and hard character safeguards are independent',()=>{
  const counter={name:'fixture-exact-per-character',exact:true,count:t=>t.length};
  const budget=createTokenBudget({query:'q',counter,limits:{knowledgeTokens:4}});
  assert.equal(budget.assess('1234').fits,true);assert.equal(budget.assess('12345').fits,false);
  assert.equal(budget.assess('1234').exact,true);
  assert.equal(createTokenBudget({query:'q',counter,limits:{maxInputChars:1}}).assess().fits,false);
  assert.throws(()=>createTokenBudget({counter:{name:'bad',count:()=>NaN}}).assess(),/invalid_token_counter/);
});
