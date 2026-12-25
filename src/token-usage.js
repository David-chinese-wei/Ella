// 厂家真实 token 用量采集与汇总（不估算、不伪造）
// 只记录 provider 在 SSE 响应的 usage 字段里实际返回的 token 数。
import fs from 'node:fs'
import path from 'node:path'
import { paths } from './paths.js'

const MAX_RECORDS = 500
const STORE_FILE = path.join(paths.dataDir, 'token-usage.json')

function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8'))
    if (parsed && Array.isArray(parsed.records)) return parsed
  } catch {}
  return { version: 1, records: [] }
}

function saveStore(store) {
  try {
    fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true })
    const tmp = `${STORE_FILE}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(store), 'utf-8')
    fs.renameSync(tmp, STORE_FILE)
  } catch (err) {
    console.warn('[token-usage] save failed:', err?.message || err)
  }
}

function toInt(value) {
  const n = Number(value || 0)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

export function recordModelUsage({ provider = '', model = '', usage = {}, requestId = '', round = 0 } = {}) {
  const inputTokens = toInt(usage.inputTokens)
  const outputTokens = toInt(usage.outputTokens)
  const totalTokens = toInt(usage.totalTokens) || inputTokens + outputTokens
  if (!totalTokens) return null

  const record = {
    ts: Date.now(),
    iso: new Date().toISOString(),
    provider: String(provider || ''),
    model: String(model || ''),
    inputTokens,
    outputTokens,
    totalTokens,
    cachedTokens: toInt(usage.cachedTokens),
    reasoningTokens: toInt(usage.reasoningTokens),
    requestId: String(requestId || ''),
    round: Number(round) || 0,
  }
  const store = loadStore()
  store.records.push(record)
  if (store.records.length > MAX_RECORDS) store.records = store.records.slice(-MAX_RECORDS)
  saveStore(store)
  return record
}

export function getTokenUsageSummary({ limit = 50, since = 0 } = {}) {
  const store = loadStore()
  const records = store.records.filter(r => !since || r.ts >= since)
  const totals = { inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedTokens: 0, reasoningTokens: 0, calls: 0 }
  const byModel = {}
  for (const r of records) {
    totals.inputTokens += r.inputTokens || 0
    totals.outputTokens += r.outputTokens || 0
    totals.totalTokens += r.totalTokens || 0
    totals.cachedTokens += r.cachedTokens || 0
    totals.reasoningTokens += r.reasoningTokens || 0
    totals.calls += 1
    const key = `${r.provider || 'unknown'}/${r.model || 'unknown'}`
    if (!byModel[key]) byModel[key] = { provider: r.provider, model: r.model, inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 }
    byModel[key].inputTokens += r.inputTokens || 0
    byModel[key].outputTokens += r.outputTokens || 0
    byModel[key].totalTokens += r.totalTokens || 0
    byModel[key].calls += 1
  }
  return {
    ok: true,
    source: 'provider_usage',
    unit: 'tokens',
    storeFile: STORE_FILE,
    totals,
    byModel: Object.values(byModel).sort((a, b) => b.totalTokens - a.totalTokens),
    latest: records[records.length - 1] || null,
    recent: records.slice(-Math.min(Math.max(Number(limit) || 50, 1), MAX_RECORDS)).reverse(),
  }
}
