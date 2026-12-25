// 工作空间（workspace = 工作目录） + 任务（task = workspace 内的独立会话上下文）
// ---------------------------------------------------------------------------
// 设计目标（对齐正经 Agent 的两层模型）：
//   1) workspace 是一个工作目录/项目；一个 workspace 下可以有多个 task。
//   2) 每个 task 是独立会话上下文：对话按 task_id 隔离，切换 task 即切换上下文。
//   3) 向后兼容：默认 workspace id=1、默认 task id=1（workspace_id=1）。
//      历史对话 workspace_id/task_id 缺省 0，天然归属默认空间默认任务，不丢失。
//   4) 上下文隔离优先级：active_task_id>0 时按 task_id 过滤；
//      否则 active_workspace_id>0 时按 workspace_id 过滤；否则不过滤（历史行为）。
//   5) 状态存 SQLite（userData/data/jarvis.db），与对话同生命周期。
import path from 'node:path'
import fs from 'node:fs'
import { getDB, setWorkspaceIdGetter, setTaskIdGetter } from './db.js'
import { paths } from './paths.js'

let ready = false

// 让 db.js 写对话时盖章当前激活空间 id / 任务 id（默认 0）。
setWorkspaceIdGetter(() => {
  try { return getActiveWorkspaceId() } catch { return 0 }
})
setTaskIdGetter(() => {
  try { return getActiveTaskId() } catch { return 0 }
})

function ensureSchema() {
  if (ready) return
  const db = getDB()
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      cwd         TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL DEFAULT 1,
      name        TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS workspace_state (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
  // 对话表加归属列（0 = 默认空间 / 默认任务）
  try { db.exec(`ALTER TABLE conversations ADD COLUMN workspace_id INTEGER NOT NULL DEFAULT 0`) } catch {}
  try { db.exec(`ALTER TABLE conversations ADD COLUMN task_id INTEGER NOT NULL DEFAULT 0`) } catch {}
  try { db.exec(`CREATE INDEX IF NOT EXISTS idx_conv_workspace ON conversations(workspace_id)`) } catch {}
  try { db.exec(`CREATE INDEX IF NOT EXISTS idx_conv_task ON conversations(task_id)`) } catch {}
  // 任务级工作目录（为空时继承所属 workspace 的 cwd）
  try { db.exec(`ALTER TABLE tasks ADD COLUMN cwd TEXT NOT NULL DEFAULT ''`) } catch {}
  // 确保默认空间存在（id 1 作为默认，逻辑 id=0 也映射到它）
  const hasDefault = db.prepare('SELECT id FROM workspaces WHERE id = 1').get()
  if (!hasDefault) {
    db.prepare(`INSERT INTO workspaces (id, name, cwd) VALUES (1, ?, '')`).run('默认空间')
  }
  // 先置 ready，避免 ensureDefaultTask 内部再次调用 ensureSchema 形成递归。
  ready = true
  // 每个空间至少有一个默认任务
  ensureDefaultTask(1)
}

function getState(key, fallback) {
  ensureSchema()
  const row = getDB().prepare('SELECT value FROM workspace_state WHERE key = ?').get(key)
  return row ? row.value : fallback
}
function setState(key, value) {
  ensureSchema()
  getDB().prepare(`
    INSERT INTO workspace_state (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value))
}

function rowToWorkspace(row) {
  if (!row) return null
  return {
    id: Number(row.id),
    name: String(row.name || ''),
    cwd: String(row.cwd || ''),
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  }
}

function rowToTask(row) {
  if (!row) return null
  return {
    id: Number(row.id),
    workspaceId: Number(row.workspace_id || 1),
    name: String(row.name || ''),
    cwd: String(row.cwd || ''),
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  }
}

// 把用户选择的目录规整为绝对真实路径；相对路径以 sandbox 为基准。
function normalizeCwd(rawCwd) {
  let cwd = String(rawCwd || '').trim()
  if (!cwd) return ''
  if (!path.isAbsolute(cwd)) cwd = path.resolve(paths.sandboxDir, cwd)
  try {
    const real = fs.realpathSync(cwd)
    return fs.statSync(real).isDirectory() ? real : ''
  } catch {
    return ''
  }
}

// ── workspace CRUD ──────────────────────────────────────────────────────────
export function listWorkspaces() {
  ensureSchema()
  const db = getDB()
  const rows = db.prepare('SELECT * FROM workspaces ORDER BY id ASC').all()
  const activeId = getActiveWorkspaceId()
  return rows.map(rowToWorkspace).map((w, i) => ({
    ...w,
    active: w.id === activeId || (i === 0 && activeId === 0),
    tasks: listTasks(w.id),
  }))
}

export function getActiveWorkspaceId() {
  const raw = getState('active_workspace_id', '0')
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : 0
}

export function setActiveWorkspaceId(id) {
  const n = Number(id)
  const safe = Number.isInteger(n) && n > 0 ? n : 0
  setState('active_workspace_id', safe)
  // 切换空间后，若当前任务不属于该空间，自动切到该空间的一个任务。
  const wsId = safe || 1
  const currentTask = getActiveTaskId()
  const belongs = getDB().prepare('SELECT id FROM tasks WHERE workspace_id = ? AND id = ?').get(wsId, currentTask)
  if (!belongs) {
    setState('active_task_id', ensureDefaultTask(wsId))
  }
  return safe
}

export function getActiveWorkspace() {
  ensureSchema()
  const id = getActiveWorkspaceId()
  const db = getDB()
  const row = id === 0
    ? db.prepare('SELECT * FROM workspaces ORDER BY id ASC LIMIT 1').get()
    : db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id)
  return rowToWorkspace(row)
}

// 全应用唯一的有效工作目录口径：任务 cwd > 空间 cwd > sandbox（绝不退回安装目录）。
// 所有文件读写、命令执行、文件面板、代码变更、资源镜像都以此为默认落点。
export function getEffectiveWorkspaceCwd() {
  ensureSchema()
  const task = getActiveTask()
  const taskCwd = normalizeCwd(task?.cwd)
  if (taskCwd) return taskCwd
  const ws = getActiveWorkspace()
  const wsCwd = normalizeCwd(ws?.cwd)
  if (wsCwd) return wsCwd
  return ''
}

export function createWorkspace({ name, cwd = '' } = {}) {
  ensureSchema()
  const cleanName = String(name || '').trim().slice(0, 80) || `工作空间 ${Date.now()}`
  let cleanCwd = String(cwd || '').trim()
  if (cleanCwd && !path.isAbsolute(cleanCwd)) cleanCwd = path.resolve(paths.sandboxDir, cleanCwd)
  const db = getDB()
  const info = db.prepare(`INSERT INTO workspaces (name, cwd) VALUES (?, ?)`).run(cleanName, cleanCwd)
  const wsId = Number(info.lastInsertRowid)
  ensureDefaultTask(wsId)
  return rowToWorkspace(db.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId))
}

export function updateWorkspace(id, { name, cwd } = {}) {
  ensureSchema()
  const db = getDB()
  const row = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(Number(id))
  if (!row) return null
  const nextName = name == null ? row.name : (String(name).trim().slice(0, 80) || row.name)
  let nextCwd = cwd == null ? row.cwd : String(cwd).trim()
  if (nextCwd && !path.isAbsolute(nextCwd)) nextCwd = path.resolve(paths.sandboxDir, nextCwd)
  db.prepare('UPDATE workspaces SET name = ?, cwd = ?, updated_at = datetime("now") WHERE id = ?')
    .run(nextName, nextCwd, Number(id))
  return rowToWorkspace(db.prepare('SELECT * FROM workspaces WHERE id = ?').get(Number(id)))
}

export function deleteWorkspace(id) {
  ensureSchema()
  const n = Number(id)
  if (!n || n === 1) return { ok: false, error: '默认空间不可删除' }
  const db = getDB()
  const row = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(n)
  if (!row) return { ok: false, error: '工作空间不存在' }
  // 该空间的对话回归默认空间/默认任务（不删除数据）
  db.prepare('UPDATE conversations SET workspace_id = 0, task_id = 0 WHERE workspace_id = ?').run(n)
  db.prepare('DELETE FROM tasks WHERE workspace_id = ?').run(n)
  db.prepare('DELETE FROM workspaces WHERE id = ?').run(n)
  if (getActiveWorkspaceId() === n) {
    setState('active_workspace_id', 0)
    setState('active_task_id', ensureDefaultTask(1))
  }
  return { ok: true }
}

// ── task CRUD（workspace 内的独立会话上下文）────────────────────────────────
export function ensureDefaultTask(workspaceId) {
  ensureSchema()
  const db = getDB()
  const wsId = Number(workspaceId) || 1
  const existing = db.prepare('SELECT id FROM tasks WHERE workspace_id = ? ORDER BY id ASC LIMIT 1').get(wsId)
  if (existing) return Number(existing.id)
  const info = db.prepare('INSERT INTO tasks (workspace_id, name) VALUES (?, ?)').run(wsId, '默认任务')
  return Number(info.lastInsertRowid)
}

export function listTasks(workspaceId) {
  ensureSchema()
  const db = getDB()
  const wsId = Number(workspaceId) || 1
  const rows = db.prepare('SELECT * FROM tasks WHERE workspace_id = ? ORDER BY id ASC').all(wsId)
  const activeId = getActiveTaskId()
  return rows.map(rowToTask).map(task => ({ ...task, active: task.id === activeId }))
}

export function getActiveTaskId() {
  const raw = getState('active_task_id', '0')
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : 0
}

export function getActiveTask() {
  ensureSchema()
  const id = getActiveTaskId()
  const row = id > 0
    ? getDB().prepare('SELECT * FROM tasks WHERE id = ?').get(id)
    : getDB().prepare('SELECT * FROM tasks ORDER BY id ASC LIMIT 1').get()
  return rowToTask(row)
}

export function setActiveTaskId(id) {
  const n = Number(id)
  const safe = Number.isInteger(n) && n > 0 ? n : 0
  // 校验任务存在
  if (safe) {
    const row = getDB().prepare('SELECT workspace_id FROM tasks WHERE id = ?').get(safe)
    if (!row) return getActiveTaskId()
    // 切换任务时，其所属空间也应同步为激活空间，保证 cwd/上下文一致。
    setState('active_workspace_id', Number(row.workspace_id) || 1)
  }
  setState('active_task_id', safe)
  return safe
}

export function createTask({ workspaceId, name, cwd = '' } = {}) {
  ensureSchema()
  const db = getDB()
  const wsId = Number(workspaceId) || getActiveWorkspaceId() || 1
  const cleanName = String(name || '').trim().slice(0, 80) || `任务 ${Date.now()}`
  const cleanCwd = normalizeCwd(cwd)
  const info = db.prepare('INSERT INTO tasks (workspace_id, name, cwd) VALUES (?, ?, ?)').run(wsId, cleanName, cleanCwd)
  return rowToTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(info.lastInsertRowid))
}

export function renameTask(id, name) {
  ensureSchema()
  const db = getDB()
  const cleanName = String(name || '').trim().slice(0, 80)
  if (!cleanName) return null
  db.prepare('UPDATE tasks SET name = ?, updated_at = datetime("now") WHERE id = ?').run(cleanName, Number(id))
  return rowToTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(id)))
}

export function updateTask(id, { name, cwd } = {}) {
  ensureSchema()
  const db = getDB()
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(id))
  if (!row) return null
  const nextName = name == null ? row.name : (String(name).trim().slice(0, 80) || row.name)
  let nextCwd = row.cwd || ''
  if (cwd !== undefined) {
    if (cwd === '' || cwd === null) nextCwd = ''
    else {
      nextCwd = normalizeCwd(cwd)
      if (!nextCwd) return { error: '任务工作目录不存在' }
    }
  }
  db.prepare('UPDATE tasks SET name = ?, cwd = ?, updated_at = datetime("now") WHERE id = ?')
    .run(nextName, nextCwd, Number(id))
  return rowToTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(id)))
}

export function deleteTask(id) {
  ensureSchema()
  const n = Number(id)
  if (!n) return { ok: false, error: '任务不存在' }
  const db = getDB()
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(n)
  if (!row) return { ok: false, error: '任务不存在' }
  const count = db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE workspace_id = ?').get(Number(row.workspace_id))?.c || 0
  if (count <= 1) return { ok: false, error: '工作空间至少需要保留一个任务' }
  // 该任务的对话回归该空间的默认任务（不删除数据）
  const fallback = ensureDefaultTask(row.workspace_id)
  db.prepare('UPDATE conversations SET task_id = ? WHERE task_id = ?').run(fallback, n)
  db.prepare('DELETE FROM tasks WHERE id = ?').run(n)
  if (getActiveTaskId() === n) setState('active_task_id', fallback)
  return { ok: true }
}

// 上下文隔离范围：返回 { column, value }，供 db.js 拼装 WHERE。
// 优先级：task > workspace > 不过滤。
export function getContextScope() {
  const taskId = getActiveTaskId()
  if (taskId > 0) return { column: 'task_id', value: taskId }
  const wsId = getActiveWorkspaceId()
  if (wsId > 0) return { column: 'workspace_id', value: wsId }
  return { column: null, value: null }
}

// 校验目录存在且是文件夹
export function validateCwd(cwd) {
  const clean = String(cwd || '').trim()
  if (!clean) return { ok: true, cwd: '' }
  try {
    const resolved = path.isAbsolute(clean) ? clean : path.resolve(paths.sandboxDir, clean)
    const stat = fs.statSync(resolved)
    return stat.isDirectory()
      ? { ok: true, cwd: resolved }
      : { ok: false, error: '路径不是文件夹' }
  } catch {
    return { ok: false, error: '文件夹不存在' }
  }
}
