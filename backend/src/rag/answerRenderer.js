export function renderLocalAnswer(answer,units,{detail='standard'}={}){
  const references=units.map(u=>u.label).join(' '),text=units.map(u=>u.text).join('\n\n');
  if(units.some(u=>u.evidenceType==='diagnostic_hypothesis')){
    const titles={symptoms:'Symptoms',commonCauses:'Possible causes',investigationSteps:'Investigation',typicalEvidence:'Evidence to inspect',typicalFix:'Possible resolution',codeSearchHints:'Code search hints'};
    const groups=new Map();for(const u of units){const title=titles[u.answerField]||'Curated guidance';if(!groups.has(title))groups.set(title,[]);groups.get(title).push(`${u.text} ${u.label}`);}
    return 'Curated diagnostic guidance; no repository defect has been observed.\n\n'+[...groups].map(([title,items])=>`${title}\n${items.map(t=>`- ${t}`).join('\n')}`).join('\n\n');
  }
  if(detail==='concise'||['definition','concept'].includes(answer.intent))return `${text} ${references}`;
  if(answer.intent==='troubleshooting')return `Curated troubleshooting guidance; no repository defect has been observed.\n\n${text} ${references}`;
  if(answer.intent==='comparison')return `${text}\n\nSources: ${references}`;
  if(['implementation','configuration'].includes(answer.intent))return `${text}\n\nSource-backed guidance: ${references}`;
  return `${text}\n\nReferences: ${references}`;
}
export function renderLocalEscalation(decision){
  return ({ambiguous_question:'Please clarify the technology, topic or version. I cannot establish a complete local answer from this question.',
    conflicting_knowledge:'The governed sources contain conflicting answers. I cannot safely choose one without resolving the conflict.',
    external_evidence_required:'This needs evidence from your repository or runtime. Curated knowledge alone cannot establish what is wrong in your application.',
    current_information_required:'This needs current or explicitly version-matched documentation. The local release cannot establish that information.',
    synthesis_required:'The local release does not contain a jointly reviewed answer covering every requested part or level of detail.',
    insufficient_local_knowledge:'The local release does not contain sufficient governed knowledge for a complete answer. Please narrow the question or use an authorized investigation.'})[decision.status]||'A complete supported local answer is unavailable.';
}
