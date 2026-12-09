import {loadKnowledgeRelease} from './knowledgeRelease.js';
try{const release=await loadKnowledgeRelease();console.log(JSON.stringify({valid:true,releaseIdentity:release.releaseIdentity,...release.report},null,2));}
catch(error){console.error(`Knowledge release invalid: ${error.message}`);process.exitCode=1;}
