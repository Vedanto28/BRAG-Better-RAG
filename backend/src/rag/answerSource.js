// A reference addresses one exact string in a governed record. Array fields
// require an explicit element index, preventing an implicit join from changing spans.
const diagnosticFields=new Set(['symptoms','commonCauses','investigationSteps','typicalEvidence','typicalFix','codeSearchHints']);
export function answerSourceText(record,ref){
  if(!record||!ref||!(ref.field==='content'||diagnosticFields.has(ref.field)))throw new Error('Invalid answer source field');
  if(ref.field!=='content'&&!Array.isArray(record.symptoms))throw new Error('Diagnostic source requires a diagnostic record');
  const value=record[ref.field];
  if(Array.isArray(value)){
    if(!Number.isInteger(ref.index)||ref.index<0||ref.index>=value.length||typeof value[ref.index]!=='string')throw new Error('Invalid answer source index');
    return value[ref.index];
  }
  if(ref.index!==undefined||typeof value!=='string')throw new Error('Invalid answer source value');
  return value;
}
