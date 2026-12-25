// 上下文预算/压缩状态接口
import { jsonResponse, readJsonBody } from '../utils.js'
import { getRecentConversationTimeline } from '../../db.js'
import { config } from '../../config.js'
import {
  DEFAULT_CONTEXT_LIMIT,
  buildCompactionMessages,
  canCompactNow,
  getContextSummary,
  getContextUsage,
  shouldAutoCompact,
} from '../../context-manager.js'
import { getTokenUsageSummary } from '../../token-usage.js'

function runtimeState() {
  const state = globalThis.__ellaContextRuntimeState || {}
  return {
    commandRunning: !!state.commandRunning,
    unreadCommandResult: !!state.unreadCommandResult,
    thinkingActive: !!state.thinkingActive,
    mustRespondNow: !!state.mustRespondNow,
    pendingToolCall: !!state.pendingToolCall,
  }
}

export async function handleContextRoutes(req, res, url) {
  if (url.pathname !== '/context/usage' && url.pathname !== '/context/compact-status' && url.pathname !== '/token-usage') return false

  if (req.method === 'GET' && url.pathname === '/token-usage') {
    const limit = Number(url.searchParams.get('limit')) || 50
    const since = Number(url.searchParams.get('since')) || 0
    jsonResponse(res, 200, getTokenUsageSummary({ limit, since }))
    return true
  }

  if (req.method === 'GET' && url.pathname === '/context/usage') {
    const limit = Number(url.searchParams.get('limit')) || DEFAULT_CONTEXT_LIMIT
    const messages = getRecentConversationTimeline(60, 24).map(row => ({
      role: row.role,
      content: String(row.content || ''),
    }))
    const resources = []
    for (const row of getRecentConversationTimeline(60, 24)) {
      try {
        const meta = JSON.parse(row.resource_metadata || '[]')
        if (Array.isArray(meta)) resources.push(...meta)
      } catch {}
    }
    const usage = getContextUsage({ messages, resources, toolSchemas: [], limit })
    const safety = canCompactNow(runtimeState())
    const decision = shouldAutoCompact(usage, runtimeState())
    const compacted = getContextSummary('default')
    jsonResponse(res, 200, {
      ...usage,
      safety,
      decision,
      compacted: compacted ? { revision: compacted.revision, updatedAt: compacted.updatedAt, coveredCount: compacted.coveredCount } : null,
      contextWindow: config.contextWindow,
    })
    return true
  }

  if (req.method === 'POST' && url.pathname === '/context/compact-status') {
    try {
      const body = await readJsonBody(req)
      globalThis.__ellaContextRuntimeState = { ...(globalThis.__ellaContextRuntimeState || {}), ...body }
      jsonResponse(res, 200, { ok: true, state: runtimeState() })
    } catch (err) {
      jsonResponse(res, 400, { ok: false, error: err?.message || 'invalid body' })
    }
    return true
  }

  if (req.method === 'GET' && url.pathname === '/context/compact-status') {
    jsonResponse(res, 200, { ok: true, state: runtimeState() })
    return true
  }
  return false
}
