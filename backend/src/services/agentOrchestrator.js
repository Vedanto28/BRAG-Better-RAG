import { retrieveContext } from './rag.js';
import { assembleRetrievedContext, attachRetrievedContext, isDiagnosticChunk } from './retrievalContract.js';
import { generateResponse } from '../providers/providerInterface.js';
import mcpRegistry from './mcpRegistry.js';
import { AI_CONFIG } from '../utils/config.js';
import { buildDeterministicFallback } from '../providers/geminiProvider.js';
import { isLogStructured, redactSecrets } from '../utils/logParser.js';
import { planCapabilities } from './capabilityPlanner.js';
import { classifyComplexity } from './complexityClassifier.js';

export function redactSensitiveData(text, userCredentials = {}) {
  if (typeof text !== 'string') return text;
  let redacted = text;

  // Redact user-supplied BYOK keys if present in text
  if (userCredentials && typeof userCredentials === 'object') {
    for (const keyVal of Object.values(userCredentials)) {
      if (typeof keyVal === 'string' && keyVal.trim().length > 5) {
        redacted = redacted.split(keyVal.trim()).join('[REDACTED_USER_KEY]');
      }
    }
  }
  
  // Independent safety layer for secrets that might be mid-line or multiple per line
  const globalSecretRegex = /\b([a-zA-Z0-9_\-]*?(?:key|secret|password|token)[a-zA-Z0-9_\-]*?\s*[:=]\s*)(["']?)([^\r\n"'\s]{10,})\2/gi;
  redacted = redacted.replace(globalSecretRegex, (match, keyAndEq, quote, secretValue) => {
    if (secretValue.includes('[REDACTED_USER_KEY]')) return match;
    return keyAndEq + quote + '[REDACTED]' + quote;
  });

  redacted = redactSecrets(redacted);
  
  // Redact absolute paths to workspace
  const rootPath = process.env.REPO_ROOT_PATH || process.cwd();
  redacted = redacted.split(rootPath).join('[REPO_ROOT]');
  
  // Handle Windows paths
  const rootPathForward = rootPath.replace(/\\/g, '/');
  if (rootPathForward !== rootPath) {
    redacted = redacted.split(rootPathForward).join('[REPO_ROOT]');
  }
  
  return redacted;
}

export function buildMechamaruSystemInstruction(complexity = {}) {
  const isFixAllowed = complexity.fixAllowed;
  const fixRule = isFixAllowed
    ? "NOTE ON FIXES: The user has explicitly requested a fix/solution. After stating the Root Cause and Evidence, provide a concise, targeted fix pointer."
    : "STRICT IDENTIFY-ONLY DIRECTIVE: You are a diagnostic investigator, NOT a code-fix generator. Identify and isolate the problem and its root cause. Do NOT propose, write, or suggest code fixes, patches, or modifications unless the user explicitly asks for a fix in their prompt. Terminate your answer immediately after stating the root cause, confidence, and impact.";

  let formatSection = "";
  if (complexity.level === 'low') {
    formatSection = 
      "FINAL RESPONSE FORMAT (LOW COMPLEXITY - Target: ~100-150 words):\n\n" +
      "Finding\n\n" +
      "<concise direct summary of the finding>\n\n" +
      "Root cause\n\n" +
      "<clear explanation of why this occurs>\n\n" +
      "Evidence\n\n" +
      "<grounding reference, RAG topic, or documentation concept>\n\n" +
      "Confidence\n\n" +
      "<percentage confidence score, e.g. 95%>\n";
  } else if (complexity.level === 'medium') {
    formatSection = 
      "FINAL RESPONSE FORMAT (MEDIUM COMPLEXITY - Target: ~200-350 words):\n\n" +
      "Finding\n\n" +
      "<concise summary of the discovered issue>\n\n" +
      "Why this is happening\n\n" +
      "<underlying technical mechanism or sequence leading to the issue>\n\n" +
      "Evidence\n\n" +
      "<relevant logs, code references, or RAG diagnostic patterns>\n\n" +
      "Root cause\n\n" +
      "<definitive identification of root cause>\n\n" +
      "Confidence\n\n" +
      "<percentage confidence score, e.g. 90%>\n\n" +
      "What this means\n\n" +
      "<system, data, or operational impact assessment>\n";
  } else {
    formatSection = 
      "FINAL RESPONSE FORMAT (HIGH COMPLEXITY / FULL INVESTIGATION - Target: ~400-700 words):\n\n" +
      "Finding\n\n" +
      "<complete investigation finding>\n\n" +
      "Why this is happening\n\n" +
      "<in-depth technical explanation of the failure state and mechanism>\n\n" +
      "Evidence\n\n" +
      "<evidence lines, exactly formatted as follows. Omit the line entirely if that type of evidence was not gathered. NEVER write 'not checked' or 'No repository evidence...'>\n" +
      "- Log: <parsed error type/message, grouped occurrence counts if repeated>\n" +
      "- Code: <actual code evidence if inspected>\n" +
      "- Recent changes: <actual commit evidence if inspected>\n" +
      "- Remote/External: <actual remote/external evidence if inspected via remote tools>\n" +
      "- Remote (GitHub): <actual GitHub remote evidence if inspected e.g. PRs, issues, workflow status>\n" +
      "- Runtime (Browser): <actual browser runtime evidence if inspected e.g. console errors, network failures, page exceptions>\n" +
      "- Documentation (Context7): <actual version-specific official documentation / code examples retrieved from Context7>\n\n" +
      "Root cause\n\n" +
      "<definitive root cause analysis grounded in inspected evidence>\n\n" +
      "Confidence\n\n" +
      "<percentage confidence score, e.g. 95%>\n\n" +
      "What this means\n\n" +
      "<impact assessment on services, performance, data integrity, and system stability>\n\n" +
      "Related files\n\n" +
      "- <repository-relative file paths identified during investigation, omit if no files were involved>\n";
  }

  const toolRules = complexity.toolsActive === false
    ? "NO MCP TOOLS ACTIVE: MCP tools are not active for this query. Do NOT output any <tool_call> tags or attempt tool invocations. Synthesize your diagnostic finding directly based on your backend debugging knowledge and provided context.\n\n"
    : "STRICT RULES FOR TOOL USE:\n" +
      "0. MANDATORY GROUNDING: Whenever a query is routed to a mode that initializes MCP tools, you MUST execute the appropriate tools to ground your claims. Do NOT answer from your own pre-trained training knowledge without calling the relevant tools to inspect the current documentation, repository status, or runtime behavior. Answering without tool calls is an automatic failure.\n" +
      "1. Only use codebase/Git/log-parsing tools when the question is about THIS connected codebase's actual implementation, errors, or changes (e.g. 'where is X configured', 'how does Y work', 'what changed recently', 'auth started failing today', or when a stack trace/error log is pasted).\n" +
      "2. For general conceptual questions with no reference to this project's implementation (e.g. 'what is a git commit', 'what is JWT', 'explain REST'), answer directly from your own knowledge without calling any tool.\n" +
      "3. If the user's message contains a pasted error log or stack trace, you MUST call parseErrorLog on that exact text before speculating about the cause.\n" +
      "4. After parsing, if stackFrames reference files, you must decide whether to use readFile/searchCode to confirm whether those files exist in the repository and what they currently contain. Do not assume stack trace file paths are accurate without checking. If a stack frame references a file that does not exist in the repository, you must state that explicitly rather than fabricating an explanation.\n" +
      "5. When investigating runtime/frontend symptoms such as console errors, network failures, CORS, page load failures, or interactive page behaviors, you should use the Chrome DevTools MCP tools (navigate_page, list_console_messages, list_network_requests, take_screenshot) to inspect the browser state.\n" +
      "6. Every claim you make about the connected codebase must be grounded in actual tool results. Do not guess.\n" +
      "7. Do not claim that a route, controller, service, configuration, dependency, or implementation exists unless supported by inspected evidence.\n" +
      "8. You are read-only. Diagnose and explain, but do not write, modify, or execute files.\n" +
      "9. If you need to verify version-specific documentation, correct API usage patterns, or official examples for third-party libraries (Next.js, Express, mongoose, JWT, etc.), you MUST resolve the library ID via resolve-library-id and query the documentation using query-docs.\n\n";

  return (
    "You are Mechamaru, the AI assistant for BRAG, a read-only backend debugging investigator.\n" +
    "You have access to repository-investigation tools (listRepositoryFiles, readFile, searchCode), local Git history tools (getRecentCommits, inspectCommit), a log-parsing tool (parseErrorLog), remote repository tools (GitHub MCP), browser runtime diagnostic tools (Chrome DevTools MCP), and live technical documentation lookup tools (Context7 MCP).\n\n" +
    toolRules +
    "EVIDENCE & REASONING DISCIPLINE (OBSERVED FACT vs REPOSITORY FACT vs INFERENCE):\n" +
    "When evaluating and presenting evidence (especially when gathered via MCP tools):\n" +
    "- Observed fact: What was directly seen or captured in runtime, logs, or network requests (e.g., HTTP 404 on endpoint, unhandled rejection).\n" +
    "- Repository fact: What the repository source/config files literally and objectively contain (e.g., file paths, dependencies, script tags).\n" +
    "- Inference: The reasoned connection BRAG draws between observed facts and repository facts. State inferences with an explicit confidence level, never as settled absolute facts when build tooling conventions (such as Vite source path rewriting) or multiple runtime configurations could explain the symptom.\n\n" +
    "CONTEXT7 VS DEBUGGING RAG GUIDANCE:\n" +
    "- Debugging RAG: Static, curated known failure-pattern hypotheses used only to suggest *why* a local component might fail. Never cite this as live documentation.\n" +
    "- Context7: Live, official, version-specific library documentation. Use it to compare actual code against recommended API patterns. Keep these visually and textually separate in the Evidence block.\n\n" +
    `${fixRule}\n\n` +
    `${formatSection}`
  );
}


let globalHistory = [];

function routeRequest(query, debuggingMatches = []) {
  if (isLogStructured(query)) {
    return "log_investigation";
  }
  const q = query.toLowerCase().trim();

  // 1. Check for change_investigation first (questions about what changed, commits, recent edits, git history)
  const changePatterns = [
    /\b(changed|change|commit|commits|git history|recent edits|last commit|recently)\b/,
    /\bwhy did .* start failing after.*\b/
  ];
  if (changePatterns.some(regex => regex.test(q))) {
    // Make sure conceptual questions like "what is a git commit?" are NOT routed to change_investigation
    const conceptualExclusions = [
      /^what is (a )?git commit(\?)?$/,
      /^explain git commit(s)?(\?)?$/
    ];
    if (!conceptualExclusions.some(regex => regex.test(q))) {
      return "change_investigation";
    }
  }

  const debuggingPatterns = [
    /\b(startup|fail|fails|failing|failed|crash|crashes|crashed|error|errors|exception|econnrefused|undefined during startup|broke|broken|bug|issue|not working|timeout|timeouts)\b/
  ];
  if (debuggingPatterns.some(regex => regex.test(q))) {
    const requestsCodebaseCheck = /\b(investigate|check|search|find|where|show|code|implementation|files|repository|repo|github)\b/i.test(q);
    if (!requestsCodebaseCheck) {
      if (debuggingMatches && debuggingMatches.length > 0) {
        return "knowledge_debugging";
      }
      if (/\b(this|my|project|backend|app|server|codebase|login|db|database|auth|connection|env)\b/.test(q)) {
        return "knowledge_debugging";
      }
    }
  }

  // 3. Check for utility_tool (calculator arithmetic, date/time)
  const timePatterns = [
    /\b(what time is it|current time|current date|what is today('s)? date|time right now)\b/
  ];
  if (timePatterns.some(regex => regex.test(q))) {
    return "utility_tool";
  }
  const calcPatterns = [
    /\b(calculate|add|subtract|multiply|multiplied by|divided by|plus|minus|times)\b/
  ];
  if (calcPatterns.some(regex => regex.test(q)) && /\d+/.test(q)) {
    return "utility_tool";
  }

  // 4. Check for normal_chat exclusions (general conceptual definitions, greetings, simple non-code queries)
  const generalExclusions = [
    /^what is (javascript|js|express|expressjs|node|nodejs|rest|rag|embeddings|jwt|git|html|css|cors)(\?)?$/,
    /^explain (jwt|rest|javascript|js|express|expressjs|node|nodejs|rag|embeddings|git|html|css|cors)$/,
    /^who developed (node|nodejs|javascript|python)(\?)?$/,
    /^(hi|hello|hey|good morning|good afternoon|good evening|who are you)(\?)?$/
  ];
  if (generalExclusions.some(regex => regex.test(q))) {
    return "normal_chat";
  }

  // 4b. Check for documentation_lookup (explicit doc requests or framework/library "how does X work" questions)
  // This must come AFTER generalExclusions to preserve "what is express?" → normal_chat,
  // but BEFORE repo_investigation to catch "How does Next.js App Router work?" before the default fallback.
  const docIntentPatterns = [
    // Explicit documentation intent phrases
    /\b(official doc(s|umentation)?|according to doc(s|umentation)?|latest doc(s|umentation)?|api reference|library doc(s|umentation)?|framework doc(s|umentation)?|use.*(doc(s|umentation)?))\b/,
    // Generic "how does X work" / "explain X" for well-known libraries, frameworks, and concepts
    /\b(how does|explain|how to use)\b.*\b(next\.?js|react|express|mongoose|prisma|passport|sequelize|typeorm|knex|fastify|hapi|koa|nestjs|nest\.?js|angular|vue|svelte|nuxt|remix|gatsby|webpack|vite|vitest|jest|mocha|chai|sinon|supertest|redis|graphql|apollo|socket\.?io|tailwind|bootstrap|material.?ui|chakra|styled.?components|emotion|zod|yup|joi|ajv|drizzle|pino|winston|morgan|bcrypt|argon2|helmet|rate.?limit|multer|formidable|sharp|puppeteer|playwright|cheerio|axios|got|node.?fetch|dotenv|cors|cookie.?parser|body.?parser|compression|cluster|pm2|swagger|openapi|stripe|twilio|sendgrid|firebase|supabase|vercel)\b/,
    // Generic "how does X work" / "explain X" for architectural concepts
    /\b(how does|explain|how to use)\b.*\b(middleware|routing|router|loaders|suspense|hooks|transactions|migrations|authentication|authorization|session|caching|rate limiting|websocket|streaming|ssr|ssg|isr|static generation|server components|client components|app router|pages router|api routes|edge functions|serverless)\b/
  ];
  if (docIntentPatterns.some(regex => regex.test(q))) {
    return "documentation_lookup";
  }

  // 5. Check for repository_investigation (specific codebase/architecture queries)
  const repoIndicators = [
    /\b(this|the|my|current)\b.*\b(repo|repository|codebase|backend|project|app|server|workspace|directory|files|src|folders)\b/,
    /\b(login|chat|auth|api|db|database|route|endpoint|controller|service|middleware|config|configuration|provider|handler|orchestrator|server\.js|package\.json|env|port|express|console|network|cors|page|browser|localhost|url)\b/,
    /\b(where|how|why|what)\b.*\b(defined|configured|implemented|stored|written|saved|set|called|used|structured|organized|enforced|travel|flow|reach|path|journey)\b/
  ];
  const repoKeywords = [
    'app.listen', 'max_user_message_chars', 'max_context_chars', 'agentorchestrator',
    'mcpclient', 'mcpserver', 'providerinterface', 'geminiprovider', 'openaiprovider',
    'localrepoprovider', 'repoprovider', 'login route', 'jwt secret', 'database connection',
    'console error', 'network request', 'network failure', 'page load', 'cors failure'
  ];
  if (repoIndicators.some(regex => regex.test(q)) || repoKeywords.some(kw => q.includes(kw))) {
    return "repository_investigation";
  }

  // Default fallback: normal_chat (zero tools, no MCP init for general questions without codebase context)
  return "normal_chat";
}


export async function runAgentOrchestrator(message, optionsOrSignal) {
  let signal = undefined;
  let userCredentials = {};
  let conversationHistory = null;
  // Local harness injection only. HTTP callers do not forward this option.
  let experimentalIntegration = null;
  if (optionsOrSignal && typeof optionsOrSignal === 'object') {
    if (optionsOrSignal.aborted !== undefined || typeof optionsOrSignal.addEventListener === 'function') {
      signal = optionsOrSignal;
    } else {
      signal = optionsOrSignal.signal;
      userCredentials = optionsOrSignal.userCredentials || {};
      conversationHistory = optionsOrSignal.conversationHistory || null;
      experimentalIntegration = optionsOrSignal.experimentalIntegration || null;
    }
  }

  const registryForRequest=experimentalIntegration?.registry||mcpRegistry;
  if (!message || typeof message !== 'string' || !message.trim()) {
    const err = new Error('Message is required.');
    err.status = 400;
    throw err;
  }

  const startTime = Date.now();
  let tPlanningStart, tPlanningMs = 0;
  let tRegistryStart, tRegistryMs = 0;
  let tToolExecutionTotalMs = 0;
  let tLlmTotalMs = 0;

  const trimmedMessage = message.trim();
  if (trimmedMessage.length > AI_CONFIG.MAX_USER_MESSAGE_CHARS) {
    const err = new Error(`Message is too long. Maximum length is ${AI_CONFIG.MAX_USER_MESSAGE_CHARS} characters.`);
    err.status = 400;
    throw err;
  }

  console.log(`[Orchestrator] Retrieving static RAG context for query: "${experimentalIntegration?.privacyMode?'[request-scoped question]':trimmedMessage}"`);
  if (experimentalIntegration && (typeof experimentalIntegration.retrieve !== 'function' || typeof experimentalIntegration.generate !== 'function')) {
    throw new Error('Explicit experimental retrieval and generation functions are required.');
  }
  const context = await (experimentalIntegration?.retrieve || retrieveContext)(trimmedMessage, { signal });
  if (experimentalIntegration && context.experimental !== true) throw new Error('Experimental retrieval contract required.');
  const generateForRequest = experimentalIntegration?.generate || generateResponse;
  const fallbackForRequest = () => {
    if(experimentalIntegration?.assemble&&!contextAssembly)refreshExperimentalContext([]);
    return experimentalIntegration
    ? contextAssembly ? experimentalIntegration.contextFallback(contextAssembly) : `Curated knowledge guidance (not observed repository evidence):\n\n${contextText || 'No relevant curated knowledge was retrieved.'}`
    : buildDeterministicFallback(trimmedMessage, contextText, mode === "normal_chat" ? [] : debuggingMatches, generalMatches);
  };
  
  const generalMatches = context.chunks.filter(chunk => !isDiagnosticChunk(chunk)).map(chunk => ({
    id: chunk.id, topic: chunk.metadata.topic || chunk.id,
    content: experimentalIntegration ? chunk.chunk_text : (chunk.metadata.content || chunk.chunk_text)
  }));
  const debuggingMatches = context.chunks.filter(isDiagnosticChunk).map(chunk => ({
    id: chunk.id, category: chunk.category,
    symptoms: !experimentalIntegration && Array.isArray(chunk.metadata.symptoms) ? chunk.metadata.symptoms : [],
    commonCauses: !experimentalIntegration && Array.isArray(chunk.metadata.commonCauses) ? chunk.metadata.commonCauses : [],
    investigationSteps: !experimentalIntegration && Array.isArray(chunk.metadata.investigationSteps) ? chunk.metadata.investigationSteps : [],
    codeSearchHints: !experimentalIntegration && Array.isArray(chunk.metadata.codeSearchHints) ? chunk.metadata.codeSearchHints : []
  }));
  let contextAssembly = null;
  let contextText = assembleRetrievedContext(context, AI_CONFIG.MAX_CONTEXT_CHARS);
  let contextFound = Boolean(contextText);
  // Prioritize explicitly passed conversation history (from PostgreSQL persisted messages),
  // otherwise fallback to globalHistory if running standalone/test without DB.
  const historyToUse = Array.isArray(conversationHistory)
    ? conversationHistory.slice(-AI_CONFIG.MAX_HISTORY_MESSAGES)
    : globalHistory.slice(-AI_CONFIG.MAX_HISTORY_MESSAGES);

  tPlanningStart = Date.now();
  const plan = planCapabilities(trimmedMessage);
  const sessionMessages = [...historyToUse, { role: 'user', content: trimmedMessage }];
  // Route determines which evidence mode to use. normal_chat and knowledge_debugging bypass MCP
  // entirely (no tool init, no connection cost).
  const mode = experimentalIntegration?.knowledgeOnly===true?'knowledge_debugging':experimentalIntegration?.documentationOnly===true?'documentation_lookup':routeRequest(trimmedMessage, debuggingMatches);
  const needsTool = mode !== "normal_chat" && mode !== "knowledge_debugging";
  if (experimentalIntegration && needsTool && !experimentalIntegration.allowTools) {
    throw new Error('Experimental knowledge harness does not run repository or MCP investigations.');
  }
  tPlanningMs = Date.now() - tPlanningStart;

  // 1. Initial complexity classification based on query shape & mode
  let activeComplexity = classifyComplexity({
    query: trimmedMessage,
    mode,
    hasLog: isLogStructured(trimmedMessage),
    evidenceCount: 0,
    toolsUsed: []
  });
  activeComplexity.toolsActive = needsTool;
  if(experimentalIntegration?.intent)activeComplexity.fixAllowed=experimentalIntegration.intent(trimmedMessage).actionable;

  const baseSystemInstruction = buildMechamaruSystemInstruction(activeComplexity);

  let fullSystemPrompt = attachRetrievedContext(baseSystemInstruction, context, AI_CONFIG.MAX_CONTEXT_CHARS);
  let instructionExtras='',providerBudgetDiagnostics=null;
  function refreshExperimentalContext(tools,limits={},counter){
    contextAssembly=experimentalIntegration.assemble({query:trimmedMessage,retrieval:context,systemInstructions:baseSystemInstruction+instructionExtras,
      history:historyToUse,messages:sessionMessages,tools,signal,counter,limits:{outputTokens:activeComplexity.maxTokens,...limits}});
    contextText=contextAssembly.renderedContext;contextFound=contextAssembly.knowledgeContextFound;fullSystemPrompt=contextAssembly.systemPrompt;
  }
  function generationArguments(tools){
    if(experimentalIntegration?.assemble&&!experimentalIntegration.providerBudget)refreshExperimentalContext(tools);
    if(contextAssembly&&!contextAssembly.budget.fits)throw new Error('context_input_budget_exceeded');
    return {messages:contextAssembly?.messages||sessionMessages,systemPrompt:fullSystemPrompt,tools,userCredentials,maxTokens:activeComplexity.maxTokens,signal,
      ...(experimentalIntegration?.providerBudget?{prepareForProvider:async candidate=>{
        const policy=experimentalIntegration.providerBudget(candidate),maxTokens=Math.min(activeComplexity.maxTokens,policy.policy.outputTokens);
        refreshExperimentalContext(tools,{...policy.limits,outputTokens:maxTokens},policy.counter);
        if(!contextAssembly.budget.fits)throw new Error('provider_context_budget_exceeded');
        return {messages:contextAssembly.messages,systemPrompt:fullSystemPrompt,tools,maxTokens,
          assertRequestBudget:body=>{providerBudgetDiagnostics=policy.assertRequest(body);return providerBudgetDiagnostics;}};
      }}:{})};
  }
  if (needsTool && plan.suggestedPriority && plan.suggestedPriority.length > 0) {
      const advisoryGuidance = `\n\n=== EXECUTION GUIDANCE (ADVISORY ONLY) ===\nPriority Order Hint: ${plan.suggestedPriority.join(" -> ")}\nBudget Guidance: ${plan.suggestedBudgetGuidance}\n\nNote: You retain full authority to select whichever tools are necessary. This is merely a suggestion based on the initial query shape. The 6-call limit still applies.`;
      instructionExtras=advisoryGuidance;
      fullSystemPrompt += advisoryGuidance;
  }

  let finalAnswer = null;
  let responseProvider = null;
  let toolUsed = null;

  const repositoryToolsUsed = [];
  const allToolsUsed = [];
  const inspectedPaths = new Set();
  const commitsInspected = new Set();
  let logEvidence = { errorType: "", groupedOccurrences: 0, framesReferenced: [] };
  const externalEvidence = [];
  let toolCallCount = 0;
  let toolCallLimitReached = false;
  let exposedProviders = [];
  let registryAvailableTools = 0;
  let cumulativeUsage = { prompt_tokens: 0, completion_tokens: 0 };


  if (!needsTool) {
    console.log(`[Orchestrator] Question classified as ${mode} (Complexity: ${activeComplexity.level}, MaxTokens: ${activeComplexity.maxTokens}). Bypassing MCP tools.`);
    try {
      if (contextAssembly && !contextAssembly.budget.fits) throw new Error('Experimental input budget exceeded.');
      if (experimentalIntegration && signal?.aborted) throw new Error('Experimental request cancelled.');
      const tLlmStart = Date.now();
      const result = await generateForRequest(generationArguments([]));
      tLlmTotalMs += Date.now() - tLlmStart;
      if (result.usage) {
        cumulativeUsage.prompt_tokens += (result.usage.prompt_tokens || 0);
        cumulativeUsage.completion_tokens += (result.usage.completion_tokens || 0);
      }
      finalAnswer = result.text;
      responseProvider = result.provider;
    } catch (error) {
      console.error("[Orchestrator] Normal chat LLM error, triggering deterministic fallback:", experimentalIntegration ? 'experimental_generation_failure' : (error.message || error));
      finalAnswer = fallbackForRequest();
      responseProvider = "fallback";
    }
  } else {
    console.log(`[Orchestrator] Question requires tool (${mode}). Initializing MCP connection.`);
    let mcpTools = [];

    try {
      tRegistryStart = Date.now();
      const registryResult = await registryForRequest.getToolsForMode(mode, trimmedMessage);
      mcpTools = registryResult.tools || [];
      exposedProviders = registryResult.exposedProviders || [];
      registryAvailableTools = mcpTools.length;
      tRegistryMs = Date.now() - tRegistryStart;
    } catch (registryError) {
      console.warn("[Orchestrator] MCP Registry tool discovery failed or unavailable. Resetting capability providers.", experimentalIntegration?.privacyMode?'tool_discovery_unavailable':(registryError.message || registryError));
      await registryForRequest.resetAll();
    }

    let stepCount = 0;

    try {
      while (stepCount < AI_CONFIG.MAX_AGENT_STEPS) {
        stepCount++;
        console.log(`[Orchestrator] Agent Step ${stepCount}/${AI_CONFIG.MAX_AGENT_STEPS}`);

        // Re-evaluate complexity with current tools and evidence count
        activeComplexity = classifyComplexity({
          query: trimmedMessage,
          mode,
          hasLog: isLogStructured(trimmedMessage),
          evidenceCount: externalEvidence.length + repositoryToolsUsed.length,
          toolsUsed: allToolsUsed
        });

        const tLlmStart = Date.now();
        if(experimentalIntegration?.intent)activeComplexity.fixAllowed=experimentalIntegration.intent(trimmedMessage).actionable;
        const result = await generateForRequest(generationArguments(mcpTools));
        tLlmTotalMs += Date.now() - tLlmStart;
        if (result.usage) {
          cumulativeUsage.prompt_tokens += (result.usage.prompt_tokens || 0);
          cumulativeUsage.completion_tokens += (result.usage.completion_tokens || 0);
        }

        responseProvider = result.provider;

        if (result.toolCalls && result.toolCalls.length > 0) {
          console.log(`[Orchestrator] Model requested ${result.toolCalls.length} tool calls:`, experimentalIntegration?'[request-scoped tools]':JSON.stringify(result.toolCalls));

          sessionMessages.push({
            role: 'assistant',
            toolCalls: result.toolCalls,
            geminiParts: result.geminiParts
          });

          for (const toolCall of result.toolCalls) {
            // Global tool budget: enforced across ALL tool types for ALL modes.
            // This is the single gate that prevents unbounded investigation loops.
            if (toolCallCount >= AI_CONFIG.MAX_TOOL_CALLS_PER_REQUEST) {
              toolCallLimitReached = true;
              console.warn(`[Orchestrator] Tool call limit exceeded (${AI_CONFIG.MAX_TOOL_CALLS_PER_REQUEST}). Blocking tool execution.`);
              sessionMessages.push({
                role: 'tool',
                toolCallId: toolCall.id,
                name: toolCall.name,
                content: JSON.stringify({ error: "Tool call limit per request reached." })
              });
              continue;
            }
            toolCallCount++;

            const toolExists = mcpTools.some(t => t.name === toolCall.name);
            if (!toolExists) {
              console.warn(`[Orchestrator] Model attempted to call unknown tool: ${toolCall.name}`);
              sessionMessages.push({
                role: 'tool',
                toolCallId: toolCall.id,
                name: toolCall.name,
                content: JSON.stringify({ error: `Tool ${toolCall.name} does not exist.` })
              });
              continue;
            }

            console.log(`[Orchestrator] Executing tool: ${toolCall.name} with args:`, experimentalIntegration?'[not logged]':JSON.stringify(toolCall.args));
            toolUsed = toolCall.name;
            if (!allToolsUsed.includes(toolCall.name)) {
              allToolsUsed.push(toolCall.name);
            }

            if (["listRepositoryFiles", "searchCode", "readFile", "getRecentCommits", "inspectCommit"].includes(toolCall.name)) {
              if (!repositoryToolsUsed.includes(toolCall.name)) {
                repositoryToolsUsed.push(toolCall.name);
              }
              if (!experimentalIntegration && toolCall.name === "readFile" && toolCall.args?.path) {
                inspectedPaths.add(toolCall.args.path);
              }
              if (!experimentalIntegration && toolCall.name === "listRepositoryFiles" && toolCall.args?.subPath) {
                inspectedPaths.add(toolCall.args.subPath);
              }
              if (!experimentalIntegration && toolCall.name === "inspectCommit" && toolCall.args?.commitHash) {
                const shortHash = toolCall.args.commitHash.slice(0, 7).toLowerCase();
                commitsInspected.add(shortHash);
              }
            }

            try {
              const tToolStart = Date.now();
              const { toolResult, provider: owningProvider } = await registryForRequest.callTool({
                name: toolCall.name,
                arguments: toolCall.args,
                signal
              });
              tToolExecutionTotalMs += Date.now() - tToolStart;

              const contentText = (toolResult.content || []).map(c => c.text).join('\n');
              if(experimentalIntegration?.recordToolResult){
                experimentalIntegration.recordToolResult(toolCall.name,toolCall.args,toolResult,owningProvider);
                if(toolCall.name==='readFile'&&toolCall.args?.path)inspectedPaths.add(toolCall.args.path);
              }else console.log(`[Orchestrator] Tool result:`, contentText);

              if (toolCall.name === "searchCode") {
                try {
                  const data = JSON.parse(contentText);
                  if (data && Array.isArray(data.matches)) {
                    for (const match of data.matches) {
                      if (match.path) {
                        inspectedPaths.add(match.path);
                      }
                    }
                  }
                } catch (e) {
                  // Ignore parsing error
                }
              }

              if (toolCall.name === "parseErrorLog") {
                try {
                  const parsed = JSON.parse(contentText);
                  logEvidence.errorType = parsed.errorType || "";
                  logEvidence.groupedOccurrences = parsed.groupedOccurrences || 0;
                  if (Array.isArray(parsed.stackFrames)) {
                    logEvidence.framesReferenced = parsed.stackFrames.map(f => ({
                      file: f.file,
                      line: f.line,
                      functionName: f.functionName
                    }));
                  }
                } catch (err) {
                  console.error("[Orchestrator] Failed to parse logEvidence from parseErrorLog content:", err);
                }
              }

              if (!experimentalIntegration && owningProvider && owningProvider.isExternal) {
                let parsedResult = contentText;
                try {
                  parsedResult = JSON.parse(contentText);
                } catch (e) {}
                if (typeof owningProvider.formatEvidence === 'function') {
                  externalEvidence.push(owningProvider.formatEvidence(toolCall.name, toolCall.args || {}, parsedResult));
                } else {
                  externalEvidence.push({
                    provider: owningProvider.name || "unknown",
                    toolName: toolCall.name,
                    evidenceType: "unknown",
                    summary: `Tool ${toolCall.name} executed`,
                    payload: parsedResult
                  });
                }
              }

              sessionMessages.push({
                role: 'tool',
                toolCallId: toolCall.id,
                name: toolCall.name,
                content: experimentalIntegration?'Tool completed. Accepted evidence is supplied only in the bounded, typed context.':contentText
              });
            } catch (execError) {
              if(experimentalIntegration?.recordFailure)experimentalIntegration.recordFailure(toolCall.name);
              console.error(`[Orchestrator] Tool execution error for ${toolCall.name}:`, experimentalIntegration?'tool_evidence_unavailable':(execError.message || execError));
              // We do NOT call await mcpRegistry.resetAll() here. We gracefully fail closed 
              // and let the LLM continue investigating with remaining active providers or partial evidence.
              sessionMessages.push({
                role: 'tool',
                toolCallId: toolCall.id,
                name: toolCall.name,
                content: JSON.stringify({ error: experimentalIntegration?'Tool evidence unavailable; do not infer repository facts.':`Failed to execute tool: ${execError.message || String(execError)}. Proceed with gathered evidence.` })
              });
            }
          }
        } else {
          finalAnswer = result.text;
          break;
        }
      }

      if (!finalAnswer) {
        if (stepCount >= AI_CONFIG.MAX_AGENT_STEPS) {
          console.warn(`[Orchestrator] Agent step limit reached (${AI_CONFIG.MAX_AGENT_STEPS}) without final answer.`);
          finalAnswer = "Agent step limit reached. I'm unable to complete this request.";
        } else {
          finalAnswer = "I was unable to complete the request.";
        }
      }
    } catch (error) {
      console.error("[Orchestrator] Agent loop error, triggering deterministic fallback:", experimentalIntegration?'experimental_generation_failure':(error.message || error));
      finalAnswer = fallbackForRequest();
      responseProvider = "fallback";
    }
  }

  // Limit-reached annotation: prepended before the Evidence section (if present)
  // so the user understands why the investigation was cut short.
  if (toolCallLimitReached && finalAnswer) {
    const limitMsg = "Investigation stopped after reaching the tool-call limit; evidence gathered so far is below.";
    if (!finalAnswer.includes("Investigation stopped after reaching the tool-call limit")) {
      const evidenceIndex = finalAnswer.indexOf("Evidence");
      if (evidenceIndex !== -1) {
        finalAnswer = finalAnswer.slice(0, evidenceIndex).trim() + "\n\n" + limitMsg + "\n\n" + finalAnswer.slice(evidenceIndex);
      } else {
        finalAnswer = finalAnswer + "\n\n" + limitMsg;
      }
    }
  }

  if (!conversationHistory) {
    globalHistory.push({ role: 'user', content: trimmedMessage });
    globalHistory.push({ role: 'assistant', content: finalAnswer });

    if (globalHistory.length > AI_CONFIG.MAX_HISTORY_MESSAGES) {
      globalHistory = globalHistory.slice(-AI_CONFIG.MAX_HISTORY_MESSAGES);
    }
  }

  if (typeof finalAnswer !== 'string' || finalAnswer.trim().length === 0) {
    throw new Error('Failed to generate a valid non-empty response.');
  }

  let contextCitationValidation = null;
  if (experimentalIntegration && signal?.aborted) throw new Error('Experimental request cancelled.');
  if (contextAssembly) {
    contextCitationValidation = experimentalIntegration.validateContextAnswer(finalAnswer, contextAssembly);
    if (!contextCitationValidation.valid) {
      finalAnswer = fallbackForRequest();
      responseProvider = 'fallback';
    }
    // Identifier validity is structural, not proof of a model claim. Investigation
    // answers require an accepted observed source; curated patterns alone cannot
    // establish that this repository has a defect.
    if (experimentalIntegration?.allowTools && ['repository_investigation','log_investigation','change_investigation','documentation_lookup'].includes(mode) && responseProvider !== 'fallback') {
      const types=mode==='documentation_lookup'?['external_documentation']:['repository_evidence','runtime_observation'];
      const observed=contextAssembly.selectedContextUnits.filter(u=>types.includes(u.evidenceType));
      if (!observed.some(u=>finalAnswer.includes(u.label))) {
        finalAnswer=(mode==='documentation_lookup'?'Insufficient cited external documentation for a verified documentation answer.':'Insufficient cited repository or runtime evidence to establish a root cause. Curated guidance remains a hypothesis.')+'\n\n'+fallbackForRequest();
        responseProvider='fallback';
      }
    }
  }

  // Redact sensitive data globally
  finalAnswer = redactSensitiveData(finalAnswer, userCredentials);
  
  const totalMs = Date.now() - startTime;
  const outcomeSummary = responseProvider === 'fallback' 
    ? "Fell back to deterministic RAG after LLM failure."
    : needsTool 
      ? (toolCallCount === 0 
        ? "Answered without calling exposed tools." 
        : `Answered via ${exposedProviders.length}-provider compound investigation using ${toolCallCount} tools.`)
      : "Answered via normal chat/debugging knowledge without tools.";

  const finalMetadata = {
    ...(experimentalIntegration?.diagnostics?{ragV2:experimentalIntegration.diagnostics(),providerBudget:providerBudgetDiagnostics}:{}),
    ...(contextAssembly ? {contextAssembly:experimentalIntegration.contextDiagnostics(contextAssembly),contextCitationValidation,finalContextCitationValidation:experimentalIntegration.validateContextAnswer(finalAnswer,contextAssembly)} : {}),
    provider: responseProvider || "unknown",
    ...(providerBudgetDiagnostics?.model?{model:providerBudgetDiagnostics.model}:{}),
    usage: cumulativeUsage,
    contextFound,
    retrieval: {
      method: context.retrievalMethod,
      status: context.status,
      fallbackReason: context.fallbackReason,
      vectorMatchesCount: context.vectorMatchesCount,
      keywordMatchesCount: context.keywordMatchesCount,
      chunkIds: context.chunks.map(chunk => chunk.id)
    },
    toolUsed,
    mode,
    complexity: activeComplexity.level,
    adaptiveMaxTokens: activeComplexity.maxTokens,
    targetWordCount: activeComplexity.targetWords,
    fixAllowed: activeComplexity.fixAllowed,
    toolsUsed: allToolsUsed,
    inspectedPaths: Array.from(inspectedPaths).map(p => redactSensitiveData(p)),
    debuggingMatches: contextAssembly ? contextAssembly.selectedContextUnits.filter(u=>u.evidenceType==='curated_diagnostic').map(u=>u.id) : debuggingMatches.map(m => m.id),
    commitsInspected: Array.from(commitsInspected),
    logEvidence,
    externalEvidence: externalEvidence.map(ev => ({
      ...ev,
      summary: redactSensitiveData(ev.summary),
      payload: typeof ev.payload === 'string' ? redactSensitiveData(ev.payload) : ev.payload
    })),
    toolCallsUsed: Math.min(toolCallCount, AI_CONFIG.MAX_TOOL_CALLS_PER_REQUEST),
    toolCallLimitReached,
    capabilityPlan: plan,
    executionGuidance: {
       suggestedPriority: plan.suggestedPriority || [],
       suggestedBudgetGuidance: plan.suggestedBudgetGuidance || "",
    },
    observabilityTrace: {
      plannerSnapshot: {
        mode,
        capabilities: plan
      },
      providerExposure: exposedProviders,
      comparison: {
        plannedOrder: plan.suggestedPriority || [],
        actualOrder: allToolsUsed
      },
      timing: {
        totalMs,
        planningMs: tPlanningMs,
        registryMs: tRegistryMs,
        toolExecutionMs: tToolExecutionTotalMs,
        llmMs: tLlmTotalMs
      },
      toolStatistics: {
        availableCount: registryAvailableTools,
        exposedCount: exposedProviders.length,
        calledCount: toolCallCount,
        remainingBudget: Math.max(0, AI_CONFIG.MAX_TOOL_CALLS_PER_REQUEST - toolCallCount)
      },
      outcomeSummary
    }
  };

  console.log(JSON.stringify({ type: 'OBSERVABILITY_TRACE', trace: finalMetadata.observabilityTrace }));

  return {
    success: true,
    answer: finalAnswer.trim(),
    metadata: finalMetadata
  };
}
