import {randomBytes,timingSafeEqual} from 'node:crypto';
// Process-local capability: never exposed to the browser, persisted or logged.
const capability=randomBytes(32).toString('hex');
const header='x-brag-internal-mcp';
export const internalMcpHeaders=()=>({[header]:capability});
export function requireInternalMcp(req,res,next){
  const supplied=req.headers?.[header];
  if(typeof supplied!=='string'||Buffer.byteLength(supplied)!==Buffer.byteLength(capability)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(capability)))return res.status(403).json({success:false,error:{code:'INTERNAL_MCP_ONLY',message:'Internal capability required.'}});
  next();
}
