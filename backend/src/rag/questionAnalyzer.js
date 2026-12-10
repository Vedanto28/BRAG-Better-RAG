import {normalizeQuestion} from './knowledgeRelease.js';
import {technicalIdentifiers,tokenizeTechnical} from './lexicalRetrieval.js';
import {normalizeConceptText,requestedFacets} from './answerConcepts.js';
export const TECHNOLOGIES=Object.freeze({
  JavaScript:['javascript','js'],TypeScript:['typescript','ts'],Node:['node.js','nodejs','node'],Express:['express','express.js'],React:['react'],Python:['python'],FastAPI:['fastapi'],PostgreSQL:['postgresql','postgres'],MongoDB:['mongodb','mongo'],Redis:['redis'],Docker:['docker'],Git:['git'],GitHub:['github'],Linux:['linux','posix'],HTTP:['http','https'],DNS:['dns'],TLS:['tls'],Render:['render'],Vercel:['vercel'],LangChain:['langchain'],LangGraph:['langgraph'],MCP:['mcp'],BRAG:['brag','mechamaru']});
export function analyzeQuestion(query,{history=[]}={}){
  if(typeof query!=='string'||!query.trim()||query.length>4000)return {valid:false,intent:'unknown',reason:'invalid_question'};
  const normalized=normalizeQuestion(query),tokens=new Set(tokenizeTechnical(normalizeConceptText(query)));
  const technologies=Object.entries(TECHNOLOGIES).filter(([,aliases])=>aliases.some(a=>tokens.has(a))).map(([name])=>name);
  const currentInformation=/\b(latest|newest|current version|today|this week|release date|pricing|prices|currently supported)\b/i.test(query);
  const repositoryEvidence=/\b(my|our|this|current)\s+(?:\w+\s+)?(repository|repo|codebase|app|project|server|backend|deployment)\b|\b(inspect|investigate|read|search)\b.*\b(repository|src\/|\.js\b|\.py\b|runtime|console logs|network requests)/i.test(query);
  const historyDependent=/^(?:and\b|what about\b|how about\b|(?:why|how) (?:is|does) (?:that|it)\b|can you (?:expand|elaborate|compare it)\b|explain (?:that|it)\b|give me an example[?.]?$)|\b(previous answer|above code|you said|that approach)\b/i.test(query);
  let intent='unknown';
  if(/^(?:troubleshoot|investigate|diagnose)\b/i.test(query))intent='troubleshooting';
  else if(/\b(versus|vs\.?|comparison|difference|distinguish)\b|^compare\b/i.test(query))intent='comparison';
  else if(/\b(configure|configuration|set up|setup|enable|disable|settings)\b/i.test(query))intent='configuration';
  else if(/^(?:troubleshoot|investigate|diagnose)\b/i.test(query)||/^why\b.*\b(error|fail\w*|crash\w*|exception|refused|exhaust\w*|SQLSTATE|40P01)\b/i.test(query)||(/^why\b/i.test(query)&&/\bE[A-Z]{4,}\b/.test(query)))intent='troubleshooting';
  else if(/^why\b/i.test(query))intent='concept';
  else if(/^(?:what|define)\b|\bmeaning\b/i.test(query))intent='definition';
  else if(/\bhow (?:does|do)\b(?!\s+(?:i|we)\b)|\b(explanation|explain|describe|details)\b/i.test(query))intent='concept';
  else if(/\b(implement|build|write|create|install|code example|snippet)\b|\bhow (?:do|can|should) (?:i|we)\b|\bhow to\b/i.test(query))intent='implementation';
  else if(/^(?:when|where|which|who|can|could|does|do|is|are|should|how)\b/i.test(query))intent='concept';
  else if(/\b(why|error|exception|troubleshoot|diagnose|investigate|symptoms)\b/i.test(query))intent='troubleshooting';
  else if(/\b(architecture|components|pipeline|lifecycle)\b/i.test(query))intent='architecture';
  else if(/\bhow (?:does|do)\b|\bexplain\b|\bhow .*works?\b/i.test(query))intent='concept';
  else if(/\bwhat (?:is|are|does)\b|^define\b|\bmeaning\b/i.test(query))intent='definition';
  const versions=[...query.matchAll(/\b(Express|React|Node(?:\.js)?|Python|PostgreSQL|TypeScript|LangChain|LangGraph)\s+v?(\d+(?:\.\d+){0,2})\b/gi)].map(m=>`${m[1].toLowerCase()} ${m[2]}`);
  const comparisons=intent==='comparison'?normalized.split(/\b(?:versus|vs\.?|and)\b/).map(s=>s.trim()).filter(Boolean):[];
  return {valid:true,normalized,intent,technologies,identifiers:technicalIdentifiers(query),versions,currentInformation,repositoryEvidence,historyDependent,
    detail:/\b(detailed|in.depth|step.by.step|comprehensive)\b/i.test(query)?'detailed':/\b(concise|brief|short|one sentence)\b/i.test(query)?'concise':'standard',
    codeRequired:/\b(snippet|code example|sample code)\b|\b(show|give|write|provide)\b.{0,30}\bcode\b/i.test(query),
    multipleQuestions:/\band\s+(?:how|what|why|configure|implement|write|install|interpret|translate|deploy)\b|;|\?\s+\w/i.test(query),
    multipleSubtopics:/\band\b|\balso\b|;|\?\s+\w/i.test(query),comparisonTargets:comparisons,
    hasHistory:history.length>0,requiredFacets:requestedFacets(query),terms:[...tokens]};
}
