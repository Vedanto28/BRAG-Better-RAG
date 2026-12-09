import dotenv from 'dotenv';
dotenv.config=()=>({parsed:{}});
delete process.env.DATABASE_URL;
for(const name of Object.keys(process.env))if(/API_KEY|MCP|GOOGLE_CLIENT|GITHUB_CLIENT/.test(name))delete process.env[name];
globalThis.fetch=()=>{throw new Error('ISOLATED_SQL: provider calls prohibited');};
if(process.env.BRAG_ISOLATED_SQL_AUTHORIZED!=='true')throw new Error('Explicit isolated SQL authorization required');
