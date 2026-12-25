// 上下文预算与自动压缩
// 参考：AuC 两级压缩、Codex/pi 式 compaction、Agent IDE 分层预算。
// 设计要点：
//   1) 保守估算 token（ASCII/4 + 非 ASCII 按 1 字符≈1 token），用 provider usage 校准；
//   2) 剩余 10% 时触发，但只在「安全窗口」压缩：没有正在执行的命令、没有未读结果、思考已停；
//   3) 保留最近对话原文 + 首条用户目标，早期历史折叠成结构化摘要；
//   4) 压缩失败不阻塞对话，记录事件并降级。
import { emitEvent } from './runtime/events.js'

export const DEFAULT_CONTEXT_LIMIT = 1_000_000
export const RESERVE_RATIO = 0.10
export const KEEP_RECENT_TURNS = 6
const calibrationKey = Symbol('contextUsageCalibration')

const summaries = new Map() // conversationId -> { revision, text, coveredCount, updatedAt }
let calibration = 0.9

export function estimateTokens(value) {
  if (value == null) return 0
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  let ascii = 0, nonAscii = 0
  for (let i = 0; i < text.length; i++) text.charCodeAt(i) < 128 ? ascii++ : nonAscii++
  return Math.ceil(ascii / 4 + nonAscii)
}

export function calibrateEstimation(actualInputTokens, estimatedInputTokens) {
  if (!Number.isFinite(actualInputTokens) || !Number.isFinite(estimatedInputTokens)
    || estimatedInputTokens <= 0 || actualInputTokens <= 0) return calibration
  const ratio = actualInputTokens / estimatedInputTokens
  calibration = Math.max(0.4, Math.min(3, calibration * 0.7 + ratio * 0.3))
  return calibration
}

function categoryTokens(messages = [], resources = [], toolSchemas = []) {
  const chat = messages.reduce((sum, m) => sum + estimateTokens(m?.content || ''), 0)
  const files = resources.reduce((sum, r) => sum + estimateTokens(r?.content || r?.text || ''), 0)
  const tools = estimateTokens(toolSchemas)
  return { chat, files, tools }
}

export function getContextUsage({ messages = [], resources = [], toolSchemas = [], limit = DEFAULT_CONTEXT_LIMIT } = {}) {
  const raw = categoryTokens(messages, resources, toolSchemas)
  const scale = calibration
  const chat = Math.round(raw.chat * scale)
  const files = Math.round(raw.files * scale)
  const tools = Math.round(raw.tools * scale)
  const used = chat + files + tools
  const total = Math.max(1, Number(limit) || DEFAULT_CONTEXT_LIMIT)
  const remaining = Math.max(0, total - used)
  const pct = n => Math.min(100, Math.round((n / total) * 1000) / 10)
  return {
    ok: true,
    total,
    used,
    remaining,
    usageRatio: Math.round((used / total) * 1000) / 1000,
    belowReserve: remaining <= total * RESERVE_RATIO,
    categories: {
      chat: { tokens: chat, percent: pct(chat) },
      files: { tokens: files, percent: pct(files) },
      tools: { tokens: tools, percent: pct(tools) },
    },
    calibration: Math.round(calibration * 100) / 100,
  }
}

// 安全窗口：有正在执行命令、未读命令结果、思考未停、必须立即执行的任务时都不压缩
export function canCompactNow(state = {}) {
  const reasons = []
  if (state.commandRunning) reasons.push('command_running')
  if (state.unreadCommandResult) reasons.push('unread_command_result')
  if (state.thinkingActive) reasons.push('thinking_active')
  if (state.mustRespondNow) reasons.push('must_respond_now')
  if (state.pendingToolCall) reasons.push('pending_tool_call')
  return { ok: reasons.length === 0, reasons }
}

export function shouldAutoCompact(usage, state = {}) {
  if (!usage?.belowReserve) return { ok: false, reason: 'above_reserve' }
  const safety = canCompactNow(state)
  if (!safety.ok) return { ok: false, reason: 'unsafe_window', reasons: safety.reasons }
  return { ok: true, reason: 'below_reserve_and_idle' }
}

function renderSummary(summary) {
  if (!summary) return ''
  const lines = []
  if (summary.task_goal) lines.push(`## 目标\n${summary.task_goal}`)
  if (summary.completed_steps?.length) lines.push(`## 已完成\n${summary.completed_steps.map(x => `- ${x}`).join('\n')}`)
  if (summary.key_findings?.length) lines.push(`## 关键结论\n${summary.key_findings.map(x => `- ${x}`).join('\n')}`)
  if (summary.open_issues?.length) lines.push(`## 未决事项\n${summary.open_issues.map(x => `- ${x}`).join('\n')}`)
  if (summary.file_refs?.length) lines.push(`## 文件\n${summary.file_refs.map(x => `- ${x.path}: ${x.relevance || ''}`).join('\n')}`)
  return lines.join('\n\n')
}

export function saveContextSummary(conversationId, summary) {
  const id = String(conversationId || 'default')
  const prev = summaries.get(id)
  const record = {
    revision: (prev?.revision || 0) + 1,
    text: renderSummary(summary),
    structured: summary,
    coveredCount: Number(summary?.covered_count || 0),
    updatedAt: new Date().toISOString(),
  }
  summaries.set(id, record)
  emitEvent('context_compacted', {
    conversation_id: id,
    revision: record.revision,
    tokens_before: Number(summary?.tokens_before || 0),
    tokens_after: estimateTokens(record.text),
    covered_count: record.coveredCount,
  })
  return record
}

export function getContextSummary(conversationId) {
  return summaries.get(String(conversationId || 'default')) || null
}

export function buildCompactionMessages(messages = [], keepRecentTurns = KEEP_RECENT_TURNS) {
  const keep = Math.max(1, keepRecentTurns) * 2
  const head = messages.slice(0, 1)
  const recent = messages.slice(-keep)
  const folded = messages.slice(1, Math.max(1, messages.length - keep))
  return { head, folded, recent, coveredCount: folded.length }
}

export const SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    task_goal: { type: 'string', description: '用户原始目标，一字不改复述' },
    completed_steps: { type: 'array', items: { type: 'string' } },
    key_findings: { type: 'array', items: { type: 'string' } },
    open_issues: { type: 'array', items: { type: 'string' } },
    file_refs: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, relevance: { type: 'string' } } } },
    discarded: { type: 'string' },
    covered_count: { type: 'number' },
    tokens_before: { type: 'number' },
  },
  required: ['task_goal', 'completed_steps', 'key_findings', 'open_issues'],
}

export function compactionPrompt(folded = [], previousSummary = '') {
  const body = folded.map(m => `[${m?.role || 'unknown'}] ${String(m?.content || '').slice(0, 4000)}`).join('\n\n')
  return `将以下 Agent 对话压缩为结构化摘要。必须保留用户原始目标、关键决策、未决事项和涉及文件路径；不要保留原始日志正文。\n\n${previousSummary ? `已有摘要：\n${previousSummary}\n\n` : ''}${body}`
}

export { calibrationKey }
