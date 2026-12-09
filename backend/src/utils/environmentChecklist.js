// Read-only presence report. Never emits variable values or attempts connectivity.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import dotenv from 'dotenv';
export const ENVIRONMENT_GROUPS=Object.freeze({
  core:['DATABASE_URL','BETTER_AUTH_SECRET','BETTER_AUTH_URL','GEMINI_API_KEY','GEMINI_MODEL','GROQ_API_KEY','GROQ_MODEL'],
  runtime:['NODE_ENV','PORT','REPO_ROOT_PATH','BRAG_RETRIEVAL_MODE'],
  optionalOAuth:['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GITHUB_CLIENT_ID','GITHUB_CLIENT_SECRET'],
  optionalMcp:['GITHUB_MCP_TOKEN','GITHUB_MCP_ENABLED','GITHUB_MCP_OWNER','GITHUB_MCP_REPO','CONTEXT7_MCP_TOKEN','CONTEXT7_MCP_ENABLED','CHROME_MCP_ENABLED','CHROME_EXECUTABLE_PATH','CHROME_REMOTE_DEBUGGING_URL'],
  optionalProviders:['OPENAI_API_KEY','ANTHROPIC_API_KEY','OPENROUTER_API_KEY','MISTRAL_API_KEY','CEREBRAS_API_KEY','DEEPSEEK_API_KEY','XAI_API_KEY'],
  isolatedOnly:['BRAG_EXPERIMENTAL_GEMINI_API_KEY','BRAG_EXPERIMENTAL_DATABASE_URL','BRAG_EXPERIMENTAL_LIVE_AUTHORIZED','BRAG_EXPERIMENTAL_GENERATION_AUTHORIZED','BRAG_EXPERIMENTAL_GENERATION_MODEL','BRAG_RAG_V2_AUTHORIZED','BRAG_REPOSITORY_ID']
});
const aliases={GITHUB_MCP_TOKEN:['GITHUB-MCP','GITHUB_MCP'],CONTEXT7_MCP_TOKEN:['CONTEXT7-MCP','CONTEXT7_MCP'],DEEPSEEK_API_KEY:['DEEPSEEK_MCP'],CHROME_MCP_ENABLED:['CHROME_DEVTOOLS_MCP_ENABLED']};
export function inspectEnvironmentPresence(file={},inherited={}){
  return Object.fromEntries(Object.entries(ENVIRONMENT_GROUPS).map(([group,names])=>[group,names.map(name=>{
    const candidate=[name,...(aliases[name]||[])].find(key=>String(inherited[key]||file[key]||'').trim());
    const value=candidate?(inherited[candidate]||file[candidate]):'';
    const placeholder=/^(?:<|your[-_ ]|replace[-_ ]|example[-_ ]|TODO\b)/i.test(value);
    return {name,status:!candidate?'missing':placeholder?'placeholder':candidate!==name?'present_via_alias':'present',
      source:candidate?(inherited[candidate]?'process':'backend/.env'):null,
      ...(name==='BETTER_AUTH_SECRET'&&candidate?{minimum32Characters:String(value).length>=32}:{}),
      ...(['GEMINI_MODEL','GROQ_MODEL'].includes(name)&&candidate?{separateSingleValue:!/[\s,=]/.test(value)}:{})};
  })]));
}
export async function checkLocalEnvironment(){
  let file={};try{file=dotenv.parse(await readFile(new URL('../../.env',import.meta.url),'utf8'));}catch(error){if(error.code!=='ENOENT')throw new Error('Unable to read local environment configuration');}
  return {scope:'Local file and current process only; Render environment not inspected',credentialValidity:'Not verified',groups:inspectEnvironmentPresence(file,process.env)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await checkLocalEnvironment(),null,2));
