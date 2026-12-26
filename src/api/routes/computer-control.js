// 「电脑控制悬浮窗」后端接口：把 Ella 已有的 MCP（OpenSkydive）能力
// 暴露为 observe / act / status / stop 四个 HTTP 接口。
//
// 设计要点（见 /workspace/ELLA_电脑控制悬浮窗_实现方案.md 1.6 / 2.6）：
// - 截图：走 client-manager 的 executeMcpToolRaw，保留 image base64
//   （普通 executeMcpTool 会经 compactContentItem 剥离二进制）。
// - 指令：走现有对话入队 pushMessage，让 AI Agent 用 observe/act 工具链完成，
//   不在这里猜 app/steps。
// - 停止：用模块级 AbortController 表，stop 时 abort 掉当前 observe/act 请求。
import fs from 'node:fs'
import { executeMcpToolRaw, getMcpServerStatus, listMcpTools } from '../../mcp/client-manager.js'
import { execComputerControl } from '../../fusion/computer-executor.js'
import { pushMessage } from '../../inbound-message.js'
import { hideAllVirtualCursors } from '../../virtual-cursor.js'
import { computerControlActivity } from '../../computer-control-state.js'
import { jsonResponse, readJsonBody } from '../utils.js'
import {
  isOpenSkydiveEnabled,
  USE_OPENSKYDRIVE_CONFIG_KEY,
} from '../../mcp/openskydive-bundle.js'

// 供 settings 路由复用（OpenSkydive 已内置在 Ella 中，由设置开关控制，默认关闭）
export { isOpenSkydiveEnabled, USE_OPENSKYDRIVE_CONFIG_KEY }

const PROVIDER_ID = 'openskydive'
const SERVER_ID_CANDIDATES = ['openskydive', 'OpenSkydive', 'open-skydive']
const FALLBACK_MCP_ERROR_RE = /not found|not ready|unreachable/i

// OpenSkydive 原生执行器只在 Windows / macOS 提供。
function isPlatformSupported() {
  return process.platform === 'darwin' || process.platform === 'win32'
}

// 解析内置执行器 execComputerControl 的返回（约定是 JSON 字符串，兼容已解析对象）。
function parseExecutorResult(raw) {
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) } catch { return { ok: false, error: raw } }
  }
  return raw && typeof raw === 'object' ? raw : { ok: false, error: String(raw) }
}

// 降级模式（Linux）：用内置执行器截屏并读成 base64。
async function captureBuiltinFrame() {
  try {
    const raw = await execComputerControl({ action: 'screenshot' }, { suppressOverlay: true })
    const info = parseExecutorResult(raw)
    if (!info?.ok || !info.file) return { ok: false, error: info?.error || '内置执行器截图失败' }
    const frame = fs.readFileSync(info.file).toString('base64')
    return { ok: true, frame, mime: 'image/png', file: info.file, backend: info.backend || 'builtin' }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
}

function safeUnlink(file) {
  if (!file) return
  try { fs.unlinkSync(file) } catch { /* ignore */ }
}

// observe 的降级响应：内置执行器截图。
async function respondWithFallbackFrame(res) {
  const captured = await captureBuiltinFrame()
  if (captured.ok) {
    jsonResponse(res, 200, {
      ok: true,
      frame: captured.frame,
      mime: captured.mime,
      frameTime: new Date().toISOString(),
      backend: 'builtin',
      mode: 'fallback',
      status: 'connected',
      statusState: 'connected',
      text: '内置键鼠模式截图',
    })
  } else {
    jsonResponse(res, 200, {
      ok: false,
      frame: null,
      mode: 'fallback',
      status: 'fallback-error',
      statusState: 'error',
      error: captured.error || '内置执行器截图失败',
      message: '键鼠控制截图失败',
    })
  }
  return true
}

// 当前活跃的 observe 请求控制器（stop 用）。悬浮窗是单实例，单例即可。
const activeControllers = new Map()
let activeKey = 0

function registerController(controller) {
  const key = ++activeKey
  activeControllers.set(key, controller)
  return () => activeControllers.delete(key)
}

function findServerId() {
  const tools = listMcpTools()
  for (const candidate of SERVER_ID_CANDIDATES) {
    if (tools.some(t => t.serverId === candidate)) return candidate
  }
  // 兜底：从 remoteName 里找 observe/act 的工具所属 server
  const ctl = tools.find(t => t.remoteName === 'observe' || t.remoteName === 'act')
  return ctl?.serverId || SERVER_ID_CANDIDATES[0]
}

function extractFrame(payload) {
  // payload 是 executeMcpToolRaw 的返回 { content:[...], structuredContent, ... }
  const content = Array.isArray(payload?.content) ? payload.content : []
  // 形态 a：MCP image 块
  for (const item of content) {
    if (item?.type === 'image' && typeof item.data === 'string' && item.data) {
      return {
        frame: stripDataUrl(item.data),
        mime: item.mimeType || 'image/jpeg',
      }
    }
  }
  // 形态 b：text 块里嵌 JSON（含 jpeg / frame / image 字段）
  for (const item of content) {
    if (item?.type === 'text' && typeof item.text === 'string') {
      const hit = findBase64InText(item.text)
      if (hit) return hit
    }
  }
  // 形态 c：structuredContent
  if (payload?.structuredContent) {
    const hit = findBase64InObject(payload.structuredContent)
    if (hit) return hit
  }
  return { frame: null, mime: null }
}

function stripDataUrl(value) {
  const s = String(value || '').trim()
  const m = s.match(/^data:image\/[a-z0-9.+-]+;base64,(.*)$/is)
  return m ? m[1] : s
}

function findBase64InText(text) {
  try {
    const obj = JSON.parse(text)
    const hit = findBase64InObject(obj)
    if (hit) return hit
  } catch { /* 非 JSON 文本，退回正则 */ }
  // 直接内嵌 data URL
  const m = String(text).match(/data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]{100,})/i)
  if (m) return { frame: m[1], mime: m[0].includes('png') ? 'image/png' : 'image/jpeg' }
  return null
}

function findBase64InObject(obj, depth = 0) {
  if (!obj || depth > 5) return null
  if (typeof obj === 'string') {
    const s = obj.trim()
    if (/^[A-Za-z0-9+/=\n]{100,}$/.test(s)) return { frame: s.replace(/\s/g, ''), mime: 'image/jpeg' }
    const m = s.match(/data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]{100,})/i)
    if (m) return { frame: m[1], mime: m[0].includes('png') ? 'image/png' : 'image/jpeg' }
    return null
  }
  if (Array.isArray(obj)) {
    for (const v of obj) { const hit = findBase64InObject(v, depth + 1); if (hit) return hit }
    return null
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (/jpeg|frame|image|screenshot|base64|screen/i.test(k)) {
        const hit = findBase64InObject(v, depth + 1)
        if (hit) return hit
      }
    }
    // 二次遍历兜底
    for (const v of Object.values(obj)) { const hit = findBase64InObject(v, depth + 1); if (hit) return hit }
  }
  return null
}

function textSummary(payload) {
  const content = Array.isArray(payload?.content) ? payload.content : []
  return content
    .filter(item => item?.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
    .slice(0, 8000)
}

export async function handleComputerControlRoutes(req, res, url) {
  const path = url.pathname
  if (!path.startsWith('/computer-control/')) return false

  // ---- activity（轻量轮询，不截图）：供主进程决定是否显示电脑控制覆盖层 ----
  if (path === '/computer-control/activity' && req.method === 'GET') {
    jsonResponse(res, 200, { ok: true, ...computerControlActivity() })
    return true
  }

  // ---- status ----
  if (path === '/computer-control/status' && req.method === 'GET') {
    const serverId = findServerId()
    const serverStatus = getMcpServerStatus(serverId)
    const tools = listMcpTools()
      .filter(t => t.serverId === serverId)
      .map(t => ({ name: t.remoteName, alias: t.name, description: t.description }))
    const supported = isPlatformSupported()
    const useOpenSkydive = isOpenSkydiveEnabled()
    const nativeReady = useOpenSkydive && supported && Boolean(serverStatus?.connected)
    // 未开启 OpenSkydive 或 OpenSkydive 未连接：统一走 Ella 内置键鼠执行器（全平台可用），
    // 悬浮窗不再停在「未连接/请安装 OpenSkydive」。
    if (!nativeReady) {
      const probe = await captureBuiltinFrame()
      safeUnlink(probe.file)
      const payload = {
        ok: true,
        provider: 'Ella 内置键鼠',
        serverId,
        status: probe.ok ? 'connected' : 'fallback-error',
        statusState: probe.ok ? 'connected' : 'error',
        tools: [],
        toolCount: 0,
        activeTask: activeControllers.size > 0,
        platform: process.platform,
        supported: true,
        mode: 'fallback',
        useOpenSkydive,
        openSkydiveConnected: Boolean(serverStatus?.connected),
        linuxReady: probe.ok === true,
      }
      if (!probe.ok) payload.linuxError = probe.error || '内置执行器截图失败'
      jsonResponse(res, 200, payload)
      return true
    }
    const payload = {
      ok: true,
      provider: PROVIDER_ID,
      serverId,
      status: 'connected',
      statusState: 'connected',
      tools,
      toolCount: tools.length,
      activeTask: activeControllers.size > 0,
      platform: process.platform,
      supported,
      mode: 'native',
      useOpenSkydive,
      openSkydiveConnected: true,
    }
    jsonResponse(res, 200, payload)
    return true
  }

  // ---- observe ----
  if (path === '/computer-control/observe' && (req.method === 'GET' || req.method === 'POST')) {
    let app = ''
    if (req.method === 'POST') {
      try { const body = await readJsonBody(req); app = body?.app || '' } catch { /* 允许空 body */ }
    } else {
      app = url.searchParams.get('app') || ''
    }
    const serverId = findServerId()
    // 只有用户在「设置 → 电脑控制」开启 OpenSkydive 且其 MCP 已连接时才走 OpenSkydive；
    // 否则一律使用 Ella 内置键鼠执行器截图。
    if (!isOpenSkydiveEnabled() || !isPlatformSupported() || !getMcpServerStatus(serverId)?.connected) {
      return await respondWithFallbackFrame(res)
    }
    const controller = new AbortController()
    const unregister = registerController(controller)
    const timer = setTimeout(() => controller.abort(), 180000)
    let fallbackNeeded = false
    try {
      const args = { screenshot: true, max_width: 960 }
      if (app) args.app = app
      const payload = await executeMcpToolRaw(`mcp__${serverId}__observe`, args, { signal: controller.signal })
      const serverStatus = getMcpServerStatus(serverId)
      const status = serverStatus.connected ? 'connected' : serverStatus.status

      const { frame, mime } = extractFrame(payload)
      const text = textSummary(payload)
      // 把工具返回的失败文案提到 error 字段，便于悬浮窗日志显示明确原因。
      const failureHint = payload.ok === false
        ? (text.split('\n').find(line => /fail|not found|error|not ready|unreachable|不支持|失败/i.test(line)) || text).slice(0, 300)
        : undefined
      const errorText = [payload.error, failureHint].filter(Boolean).join(' ')
      // MCP 返回失败且原因属于服务不可用/未找到/未就绪：降级到内置执行器。
      if (payload.ok === false || (!frame && FALLBACK_MCP_ERROR_RE.test(errorText))) {
        fallbackNeeded = true
      } else {
        jsonResponse(res, 200, {
          ok: payload.ok !== false,
          frame,
          mime,
          frameTime: new Date().toISOString(),
          text,
          serverId,
          status,
          statusState: serverStatus.status,
          error: payload.error || failureHint,
        })
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        jsonResponse(res, 200, { ok: false, aborted: true, message: 'observe 已取消' })
      } else if (FALLBACK_MCP_ERROR_RE.test(String(err?.message || err))) {
        fallbackNeeded = true
      } else {
        jsonResponse(res, 502, { ok: false, error: err?.message || String(err) })
      }
    } finally {
      clearTimeout(timer)
      unregister()
    }
    if (fallbackNeeded) return await respondWithFallbackFrame(res)
    return true
  }

  // ---- act ----
  if (path === '/computer-control/act' && req.method === 'POST') {
    let body
    try { body = await readJsonBody(req) } catch (err) { jsonResponse(res, 400, { ok: false, error: err.message }); return true }
    const text = String(body?.text || '').trim()
    if (!text) { jsonResponse(res, 400, { ok: false, error: 'text 不能为空' }); return true }

    const controller = new AbortController()
    const unregister = registerController(controller)
    try {
      // 复用现有对话入队，让 AI Agent 用 observe/act 工具链执行自然语言指令。
      // 第三参数 channel 用 'API'；meta 标记来源，便于审计/追踪。
      const queued = pushMessage('ID:000001', text, 'API', {
        source: 'ctl-hud',
        signal: controller.signal,
      })
      jsonResponse(res, 200, {
        ok: true,
        queued: true,
        message: '指令已提交给 AI 助手执行',
        conversationId: queued?.conversationId || 0,
      })
    } catch (err) {
      jsonResponse(res, 502, { ok: false, error: err?.message || String(err) })
    } finally {
      unregister()
    }
    return true
  }

  // ---- action（内置执行器键鼠/输入动作）----
  if (path === '/computer-control/action' && req.method === 'POST') {
    let body
    try { body = await readJsonBody(req) } catch (err) { jsonResponse(res, 400, { ok: false, error: err.message }); return true }
    const action = String(body?.action || '').trim()
    if (!action) { jsonResponse(res, 400, { ok: false, error: 'action 不能为空' }); return true }
    try {
      const raw = await execComputerControl(body, {})
      const result = parseExecutorResult(raw)
      jsonResponse(res, 200, {
        ...result,
        ok: result.ok !== false,
        action: result.action || action,
      })
    } catch (err) {
      jsonResponse(res, 502, { ok: false, action, error: err?.message || String(err) })
    }
    return true
  }

  // ---- stop ----
  if (path === '/computer-control/stop' && (req.method === 'GET' || req.method === 'POST')) {
    const count = activeControllers.size
    for (const controller of activeControllers.values()) {
      try { controller.abort() } catch { /* ignore */ }
    }
    activeControllers.clear()
    hideAllVirtualCursors()
    jsonResponse(res, 200, {
      ok: true,
      message: count > 0 ? `已取消 ${count} 个进行中的请求` : '无正在执行的任务',
      aborted: count,
    })
    return true
  }

  return false
}
