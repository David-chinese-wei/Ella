// 并行任务运行时注册表：记录正在执行 / 已完成 / 失败的任务，供 UI 查看状态并推送完成通知。
import { emitEvent } from './runtime/events.js'

const MAX_TASKS = 200
const tasks = new Map()

function normalizeId(value) {
  return String(value || '').trim().slice(0, 120) || `task-${Date.now()}`
}

export function startTask({ id, name = '', kind = 'agent', workspaceId = 0, taskId = 0, detail = '' } = {}) {
  const key = normalizeId(id)
  const record = {
    id: key,
    name: String(name || key).slice(0, 160),
    kind: String(kind || 'agent').slice(0, 40),
    workspaceId: Number(workspaceId) || 0,
    taskId: Number(taskId) || 0,
    detail: String(detail || '').slice(0, 1000),
    status: 'running',
    progress: 0,
    startedAt: new Date().toISOString(),
    finishedAt: '',
    error: '',
  }
  tasks.set(key, record)
  trimTasks()
  emitEvent('task_runtime', { action: 'start', task: record })
  return record
}

export function updateTask(id, { progress = null, detail = null, status = null } = {}) {
  const key = normalizeId(id)
  const record = tasks.get(key)
  if (!record) return null
  if (Number.isFinite(progress)) record.progress = Math.max(0, Math.min(100, Number(progress)))
  if (detail != null) record.detail = String(detail).slice(0, 1000)
  if (status && ['running', 'completed', 'failed', 'cancelled'].includes(status)) record.status = status
  emitEvent('task_runtime', { action: 'update', task: { ...record } })
  return record
}

export function finishTask(id, { ok = true, detail = '', error = '' } = {}) {
  const key = normalizeId(id)
  const record = tasks.get(key)
  if (!record) return null
  record.status = ok ? 'completed' : 'failed'
  record.progress = 100
  record.finishedAt = new Date().toISOString()
  if (detail) record.detail = String(detail).slice(0, 1000)
  if (error) record.error = String(error).slice(0, 1000)
  emitEvent('task_runtime', { action: 'finish', task: { ...record } })
  emitEvent(ok ? 'task_completed' : 'task_failed', {
    id: record.id,
    name: record.name,
    detail: record.detail,
    error: record.error,
    finished_at: record.finishedAt,
  })
  return record
}

export function cancelTask(id) {
  return finishTask(id, { ok: false, detail: '已取消', error: '' })
}

export function listTasksRuntime({ includeFinished = true } = {}) {
  const all = [...tasks.values()]
  const filtered = includeFinished ? all : all.filter(t => t.status === 'running')
  return filtered.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
}

export function clearFinishedTasks() {
  for (const [key, record] of [...tasks.entries()]) {
    if (record.status !== 'running') tasks.delete(key)
  }
  return listTasksRuntime()
}

function trimTasks() {
  if (tasks.size <= MAX_TASKS) return
  const finished = [...tasks.entries()]
    .filter(([, record]) => record.status !== 'running')
    .sort((a, b) => String(a[1].startedAt).localeCompare(String(b[1].startedAt)))
  for (const [key] of finished.slice(0, tasks.size - MAX_TASKS)) tasks.delete(key)
}
