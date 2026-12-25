// Ella 独立虚拟鼠标（AI 电脑控制专用）
// ---------------------------------------------------------------------------
// 与用户真实系统鼠标完全分离：只在 AI 执行电脑控制步骤时显示白色虚线箭头，
// 完成后自动淡出；支持 OpenSkydive act_together 等多光标并发（按任务 id 区分）。
// Electron 主进程注册 globalThis.ellaVirtualCursorBridge 接收 cursor/hide 事件。
import { EventEmitter } from 'node:events'

const DEFAULT_TTL_MS = 3500
const FINISH_TTL_MS = 1200
const MAX_CURSORS = 12

const cursors = new Map()
const timers = new Map()

function bridge() {
  return globalThis.ellaVirtualCursorBridge || null
}

function emitState() {
  const list = [...cursors.values()]
    .filter(c => c && Number.isFinite(c.x) && Number.isFinite(c.y))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .slice(0, MAX_CURSORS)
  bridge()?.emit('cursor', list)
}

function clearTimer(id) {
  const t = timers.get(id)
  if (t) { clearTimeout(t); timers.delete(id) }
}

function scheduleHide(id, ttlMs = DEFAULT_TTL_MS) {
  clearTimer(id)
  const t = setTimeout(() => {
    timers.delete(id)
    cursors.delete(id)
    emitState()
  }, Math.max(200, ttlMs))
  if (typeof t.unref === 'function') t.unref()
  timers.set(id, t)
}

export function showVirtualCursor({ id = 'ella-agent', x = 0, y = 0, label = 'Ella', action = '', ttlMs = DEFAULT_TTL_MS } = {}) {
  const px = Number(x), py = Number(y)
  if (!Number.isFinite(px) || !Number.isFinite(py)) return false
  const key = String(id || 'ella-agent').slice(0, 64)
  cursors.set(key, { id: key, x: px, y: py, label: String(label || 'Ella').slice(0, 32), action: String(action || '').slice(0, 32) })
  emitState()
  scheduleHide(key, ttlMs)
  return true
}

export function hideVirtualCursor(id) {
  if (id == null) {
    for (const key of [...cursors.keys()]) clearTimer(key)
    cursors.clear()
    emitState()
    return true
  }
  const key = String(id)
  clearTimer(key)
  if (cursors.delete(key)) emitState()
  return true
}

export function hideAllVirtualCursors() {
  return hideVirtualCursor(null)
}

/** AI 操作结束时调用：保留短暂余晖让用户看到动作落点，然后自动淡出 */
export function finishVirtualCursor(ttlMs = FINISH_TTL_MS) {
  for (const key of [...cursors.keys()]) scheduleHide(key, ttlMs)
}

function collectPoints(node, out, depth = 0, label = 'Ella') {
  if (!node || depth > 5) return
  if (typeof node === 'string') {
    try { collectPoints(JSON.parse(node), out, depth + 1, label) } catch { /* ignore */ }
    return
  }
  if (Array.isArray(node)) {
    for (const item of node) collectPoints(item, out, depth + 1, label)
    return
  }
  if (typeof node !== 'object') return

  const x = Number(node.x ?? node.screen_x ?? node.px)
  const y = Number(node.y ?? node.screen_y ?? node.py)
  const hasPoint = Number.isFinite(x) && Number.isFinite(y)
  const act = String(node.action || node.type || node.op || '')
  const isPointerAction = !act || /move|click|drag|tap|hover|pointer|mouse|press|double/i.test(act)
  if (hasPoint && isPointerAction) {
    out.push({
      x, y,
      label: String(node.cursor || node.agent || node.name || label || 'Ella'),
      action: act,
    })
  }
  for (const key of ['x2', 'y2']) {
    if (key === 'x2' && hasPoint && Number.isFinite(Number(node.x2)) && Number.isFinite(Number(node.y2))) {
      out.push({ x: Number(node.x2), y: Number(node.y2), label: String(node.cursor || node.agent || label || 'Ella'), action: 'drag-end' })
    }
  }
  for (const key of ['steps', 'actions', 'plan', 'plans', 'points', 'cursors', 'ops', 'sequence', 'tasks', 'items']) {
    if (node[key]) collectPoints(node[key], out, depth + 1, String(node.name || node.agent || label || 'Ella'))
  }
}

/** 从 MCP act / act_together / computer_control 参数里提取全部光标落点 */
export function extractVirtualCursorPoints(args = {}) {
  const out = []
  collectPoints(args, out, 0, 'Ella')
  // 去重（同一坐标同一标签只显示一次），保留多光标并发
  const seen = new Set()
  return out.filter(item => {
    const k = `${item.x},${item.y},${item.label}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  }).slice(0, MAX_CURSORS)
}

export function isComputerControlTool(name = '') {
  return /mcp__openskydive__(act|act_together|batch_act)$/i.test(String(name || ''))
    || /^(act|act_together|batch_act|computer_control)$/i.test(String(name || ''))
}

/** 在调用 AI 电脑控制工具前显示虚拟光标；返回显示的个数 */
export function trackComputerControlTool(name, args = {}) {
  if (!isComputerControlTool(name)) return 0
  const points = extractVirtualCursorPoints(args)
  if (!points.length) return 0
  const multi = points.length > 1
  points.forEach((p, i) => {
    showVirtualCursor({
      id: multi ? `ella-${i + 1}` : 'ella-agent',
      x: p.x, y: p.y,
      label: multi ? `${p.label} ${i + 1}` : p.label,
      action: p.action,
    })
  })
  return points.length
}

/** 在 /computer-control/action 这类单步动作里显示/隐藏虚拟光标 */
export function trackComputerControlAction(args = {}) {
  const points = extractVirtualCursorPoints(args)
  if (!points.length) return 0
  const p = points[0]
  showVirtualCursor({ id: 'ella-agent', x: p.x, y: p.y, label: 'Ella', action: p.action })
  return 1
}

export const __internal = { cursors, emitState }
