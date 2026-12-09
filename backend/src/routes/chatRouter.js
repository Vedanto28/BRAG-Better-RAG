import { Router } from 'express';
import { runConfiguredAgent } from '../rag/configuredAgent.js';
import {
  recordChatInteraction,
  listUserInvestigations,
  getInvestigation,
  getInvestigationMessages,
  getInvestigationEvidence,
  getInvestigationDiagnosticReport,
  updateInvestigationStatus
} from '../db/investigationRepository.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const chatRouter = Router();

const SUPPORTED_BYOK_PROVIDERS = ['gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'cerebras', 'deepseek', 'mistral', 'xai'];

/**
 * Extracts and validates user-supplied BYOK credentials from headers or request body.
 * Validates key format (non-empty, min 10 chars, no whitespace/control chars).
 * Throws a 400 validation error on malformed keys without echoing key content.
 */
function extractAndValidateUserCredentials(req) {
  const credentials = {};

  // 1. Extract from body userCredentials object if present
  if (req.body?.userCredentials && typeof req.body.userCredentials === 'object') {
    for (const [provider, keyVal] of Object.entries(req.body.userCredentials)) {
      const lowerProv = provider.toLowerCase();
      if (SUPPORTED_BYOK_PROVIDERS.includes(lowerProv) && keyVal) {
        credentials[lowerProv] = String(keyVal).trim();
      }
    }
  }

  // 2. Extract from individual x-byok-[provider]-key headers
  for (const provider of SUPPORTED_BYOK_PROVIDERS) {
    const headerName = `x-byok-${provider}-key`;
    const headerVal = req.headers[headerName];
    if (headerVal && typeof headerVal === 'string' && headerVal.trim().length > 0) {
      credentials[provider] = headerVal.trim();
    }
  }

  // 3. Extract from x-byok-keys JSON header if present
  const keysHeader = req.headers['x-byok-keys'];
  if (keysHeader && typeof keysHeader === 'string') {
    try {
      const parsed = JSON.parse(keysHeader);
      if (parsed && typeof parsed === 'object') {
        for (const [provider, keyVal] of Object.entries(parsed)) {
          const lowerProv = provider.toLowerCase();
          if (SUPPORTED_BYOK_PROVIDERS.includes(lowerProv) && keyVal) {
            credentials[lowerProv] = String(keyVal).trim();
          }
        }
      }
    } catch (e) {
      const err = new Error('Invalid JSON format in x-byok-keys header.');
      err.status = 400;
      throw err;
    }
  }

  // 4. Validate key format for each extracted key
  for (const [provider, keyVal] of Object.entries(credentials)) {
    if (!keyVal || typeof keyVal !== 'string') continue;
    
    // Check min length and whitespace/control char safety
    if (keyVal.length < 10 || /\s/.test(keyVal) || /[\x00-\x1F\x7F]/.test(keyVal)) {
      const err = new Error(`Invalid key format for provider '${provider}'. Keys must be non-empty, at least 10 characters long, and contain no whitespace.`);
      err.status = 400;
      throw err;
    }
  }

  return credentials;
}

// Protected Chat Endpoint (Requires verified session)
chatRouter.post('/chat', requireAuth, async (req, res) => {
  const startTime = Date.now();
  try {
    const { message, investigationId } = req.body ?? {};

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Message is required.',
          code: 'VALIDATION_ERROR'
        },
        metadata: {
          provider: "unknown",
          contextFound: false,
          toolUsed: null,
          mode: "unknown",
          toolsUsed: [],
          inspectedPaths: [],
          debuggingMatches: [],
          commitsInspected: [],
          logEvidence: { errorType: "", groupedOccurrences: 0, framesReferenced: [] },
          externalEvidence: [],
          toolCallsUsed: 0,
          toolCallLimitReached: false,
          capabilityPlan: {},
          executionGuidance: { suggestedPriority: [], suggestedBudgetGuidance: "" },
          observabilityTrace: {}
        }
      });
    }

    const userCredentials = extractAndValidateUserCredentials(req);
    const userId = req.user?.id || null;
    let conversationHistory = [];

    // Upfront IDOR check & conversation history hydration from PostgreSQL
    if (investigationId) {
      try {
        const existingInv = await getInvestigation(investigationId, userId);
        if (existingInv && existingInv.user_id && existingInv.user_id !== userId) {
          return res.status(403).json({
            success: false,
            error: {
              message: 'Forbidden: You do not have permission to access or append to this investigation.',
              code: 'FORBIDDEN'
            }
          });
        }
        const prevMsgs = await getInvestigationMessages(investigationId, userId);
        conversationHistory = prevMsgs.map(m => ({ role: m.role, content: m.content }));
      } catch (err) {
        if (err.status === 403) {
          return res.status(403).json({
            success: false,
            error: {
              message: 'Forbidden: You do not have permission to access or append to this investigation.',
              code: 'FORBIDDEN'
            }
          });
        }
        // If 404 or uncreated, a new investigation will be initialized
      }
    }

    const controller=new AbortController();
    req.once('aborted',()=>controller.abort());res.once('close',()=>{if(!res.writableEnded)controller.abort();});
    const result = await runConfiguredAgent(message, { userCredentials, conversationHistory, signal:controller.signal });
    const latencyMs = Date.now() - startTime;

    // Persist investigation, messages, evidence, and telemetry with user ownership
    let resolvedInvId = investigationId;
    let activeInvestigation = null;

    try {
      const persistenceRes = await recordChatInteraction({
        investigationId,
        userId,
        userMessage: message,
        assistantResult: result,
        latencyMs,
        redactionCredentials:userCredentials
      });
      resolvedInvId = persistenceRes.investigationId;
      result.investigationId = resolvedInvId;
      if (result.metadata) {
        result.metadata.investigationId = resolvedInvId;
      }
      activeInvestigation = await getInvestigation(resolvedInvId, userId);
      result.investigation = {
        id: activeInvestigation.id,
        title: activeInvestigation.title,
        status: activeInvestigation.status,
        created_at: activeInvestigation.created_at,
        updated_at: activeInvestigation.updated_at
      };
    } catch (dbErr) {
      if (dbErr.status === 403) {
        return res.status(403).json({
          success: false,
          error: {
            message: dbErr.message,
            code: 'FORBIDDEN'
          }
        });
      }
      console.warn('[ChatRouter] Non-fatal DB persistence failure:', dbErr.message);
    }

    res.json(result);
  } catch (error) {
    console.error('Chat route error:', error.message || error);
    const status = error.status || 500;
    const clientMessage = status === 400
      ? error.message
      : 'Mechamaru could not process that message.';
    res.status(status).json({
      success: false,
      error: {
        message: clientMessage,
        code: status === 400 ? 'VALIDATION_ERROR' : 'INTERNAL_SERVER_ERROR'
      },
      metadata: {
        provider: "unknown",
        contextFound: false,
        toolUsed: null,
        mode: "unknown",
        toolsUsed: [],
        inspectedPaths: [],
        debuggingMatches: [],
        commitsInspected: [],
        logEvidence: { errorType: "", groupedOccurrences: 0, framesReferenced: [] },
        externalEvidence: [],
        toolCallsUsed: 0,
        toolCallLimitReached: false,
        capabilityPlan: {},
        executionGuidance: { suggestedPriority: [], suggestedBudgetGuidance: "" },
        observabilityTrace: {}
      }
    });
  }
});

// List user investigations (Protected & Isolated)
chatRouter.get('/investigations', requireAuth, async (req, res) => {
  try {
    const investigations = await listUserInvestigations(req.user.id);
    res.json({ success: true, investigations });
  } catch (err) {
    res.status(500).json({ success: false, error: { message: err.message, code: 'INTERNAL_ERROR' } });
  }
});

// Get single investigation detail with all messages, evidence, and diagnostic reports (Protected & Anti-IDOR)
chatRouter.get('/investigations/:id', requireAuth, async (req, res) => {
  try {
    const investigation = await getInvestigation(req.params.id, req.user.id);
    const messages = await getInvestigationMessages(req.params.id, req.user.id);
    const evidence = await getInvestigationEvidence(req.params.id, req.user.id);
    const reports = await getInvestigationDiagnosticReport(req.params.id, req.user.id);
    res.json({
      success: true,
      investigation: {
        ...investigation,
        messages,
        evidence,
        reports,
        report: reports[0] || null
      }
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ success: false, error: { message: err.message, code: status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR' } });
  }
});

// Update investigation status (Protected & Anti-IDOR)
chatRouter.patch('/investigations/:id/status', requireAuth, async (req, res) => {
  try {
    const { status } = req.body || {};
    if (!status || !['active', 'completed', 'archived'].includes(status)) {
      return res.status(400).json({
        success: false,
        error: { message: 'Invalid status. Must be active, completed, or archived.', code: 'VALIDATION_ERROR' }
      });
    }
    const updated = await updateInvestigationStatus(req.params.id, status, req.user.id);
    res.json({ success: true, investigation: updated });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ success: false, error: { message: err.message, code: status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR' } });
  }
});

// Get investigation messages (Protected & Anti-IDOR)
chatRouter.get('/investigations/:id/messages', requireAuth, async (req, res) => {
  try {
    const messages = await getInvestigationMessages(req.params.id, req.user.id);
    res.json({ success: true, messages });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ success: false, error: { message: err.message, code: status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR' } });
  }
});

// Get investigation evidence (Protected & Anti-IDOR)
chatRouter.get('/investigations/:id/evidence', requireAuth, async (req, res) => {
  try {
    const evidence = await getInvestigationEvidence(req.params.id, req.user.id);
    res.json({ success: true, evidence });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ success: false, error: { message: err.message, code: status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR' } });
  }
});

// Get investigation diagnostic report (Protected & Anti-IDOR)
chatRouter.get('/investigations/:id/report', requireAuth, async (req, res) => {
  try {
    const reports = await getInvestigationDiagnosticReport(req.params.id, req.user.id);
    res.json({ success: true, reports });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ success: false, error: { message: err.message, code: status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR' } });
  }
});

export default chatRouter;
