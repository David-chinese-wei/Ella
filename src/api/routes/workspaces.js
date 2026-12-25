import { jsonResponse, readJsonBody } from '../utils.js'
import {
  listWorkspaces,
  getActiveWorkspace,
  getActiveWorkspaceId,
  getEffectiveWorkspaceCwd,
  setActiveWorkspaceId,
  createWorkspace,
  updateWorkspace,
  deleteWorkspace,
  validateCwd,
  listTasks,
  getActiveTask,
  getActiveTaskId,
  setActiveTaskId,
  createTask,
  renameTask,
  updateTask,
  deleteTask,
} from '../../workspaces.js'

export async function handleWorkspaceRoutes(req, res, url) {
  const pathname = url.pathname
  // workspace 及其下的 task 路由都归本处理器（task 为 workspace 内的独立会话上下文）。
  if (!pathname.startsWith('/workspaces') && !pathname.startsWith('/tasks')) return false

  try {
    // GET /workspaces —— 列出所有空间（含各自 tasks）+ 当前激活 id / task id
    if (req.method === 'GET' && (pathname === '/workspaces' || pathname === '/workspaces/')) {
      return jsonResponse(res, 200, {
        ok: true,
        workspaces: listWorkspaces(),
        activeId: getActiveWorkspaceId(),
        active: getActiveWorkspace(),
        activeTaskId: getActiveTaskId(),
        activeTask: getActiveTask(),
        effectiveCwd: getEffectiveWorkspaceCwd(),
      })
    }

    // GET /workspaces/active —— 当前激活空间
    if (req.method === 'GET' && pathname === '/workspaces/active') {
      return jsonResponse(res, 200, { ok: true, active: getActiveWorkspace(), activeId: getActiveWorkspaceId(), effectiveCwd: getEffectiveWorkspaceCwd() })
    }

    // POST /workspaces/activate —— 切换空间（每个任务独立上下文）
    if (req.method === 'POST' && pathname === '/workspaces/activate') {
      const body = await readJsonBody(req)
      const id = setActiveWorkspaceId(body?.id)
      return jsonResponse(res, 200, { ok: true, activeId: id, active: getActiveWorkspace(), effectiveCwd: getEffectiveWorkspaceCwd() })
    }

    // POST /workspaces —— 新建空间（选文件夹即开工作区）
    if (req.method === 'POST' && (pathname === '/workspaces' || pathname === '/workspaces/')) {
      const body = await readJsonBody(req)
      const check = validateCwd(body?.cwd || '')
      if (!check.ok) return jsonResponse(res, 400, { ok: false, error: check.error })
      // 正经 Agent 语义：同一文件夹重复打开应复用，而不是建出多个指向同目录的空间。
      const norm = (p) => String(p || '').replace(/[\\/]+$/, '').toLowerCase()
      const wanted = norm(check.cwd)
      const dup = wanted
        ? listWorkspaces().find(w => w.cwd && norm(w.cwd) === wanted)
        : null
      if (dup) {
        setActiveWorkspaceId(dup.id)
        return jsonResponse(res, 200, { ok: true, reused: true, workspace: dup })
      }
      const ws = createWorkspace({ name: body?.name, cwd: check.cwd })
      // 新建即激活，避免前端二次请求失败时仍停留在 C 盘默认空间。
      setActiveWorkspaceId(ws.id)
      return jsonResponse(res, 200, { ok: true, workspace: ws, activeId: ws.id, effectiveCwd: getEffectiveWorkspaceCwd() })
    }

    // POST /workspaces/update —— 改名 / 改目录
    if (req.method === 'POST' && pathname === '/workspaces/update') {
      const body = await readJsonBody(req)
      if (body?.cwd != null) {
        const check = validateCwd(body.cwd)
        if (!check.ok) return jsonResponse(res, 400, { ok: false, error: check.error })
        body.cwd = check.cwd
      }
      const ws = updateWorkspace(body?.id, { name: body?.name, cwd: body?.cwd })
      if (!ws) return jsonResponse(res, 404, { ok: false, error: '工作空间不存在' })
      return jsonResponse(res, 200, { ok: true, workspace: ws })
    }

    // POST /workspaces/delete —— 删除空间（对话回归默认空间）
    if (req.method === 'POST' && pathname === '/workspaces/delete') {
      const body = await readJsonBody(req)
      const result = deleteWorkspace(body?.id)
      return jsonResponse(res, result.ok ? 200 : 400, result)
    }

    // POST /workspaces/validate-cwd —— 校验目录
    if (req.method === 'POST' && pathname === '/workspaces/validate-cwd') {
      const body = await readJsonBody(req)
      return jsonResponse(res, 200, validateCwd(body?.cwd || ''))
    }

    // ── tasks：workspace 内的独立会话上下文 ──────────────────────────────
    // GET /tasks?workspace_id=1 —— 列出某空间的任务（缺省用当前空间）
    if (req.method === 'GET' && pathname === '/tasks') {
      const wsId = parseInt(url.searchParams.get('workspace_id') || '', 10)
      const target = Number.isFinite(wsId) && wsId > 0 ? wsId : getActiveWorkspaceId() || 1
      return jsonResponse(res, 200, {
        ok: true,
        tasks: listTasks(target),
        activeTaskId: getActiveTaskId(),
      })
    }

    // POST /tasks/activate —— 切换任务（同时切换上下文）
    if (req.method === 'POST' && pathname === '/tasks/activate') {
      const body = await readJsonBody(req)
      const id = setActiveTaskId(body?.id)
      return jsonResponse(res, 200, { ok: true, activeTaskId: id, activeTask: getActiveTask(), activeId: getActiveWorkspaceId(), effectiveCwd: getEffectiveWorkspaceCwd() })
    }

    // POST /tasks —— 新建任务
    if (req.method === 'POST' && pathname === '/tasks') {
      const body = await readJsonBody(req)
      const task = createTask({ workspaceId: body?.workspaceId, name: body?.name })
      return jsonResponse(res, 200, { ok: true, task })
    }

    // POST /tasks/rename —— 重命名任务
    if (req.method === 'POST' && pathname === '/tasks/rename') {
      const body = await readJsonBody(req)
      const task = renameTask(body?.id, body?.name)
      return task
        ? jsonResponse(res, 200, { ok: true, task })
        : jsonResponse(res, 400, { ok: false, error: '任务名不能为空' })
    }

    // POST /tasks/update —— 重命名任务 / 设置任务独立工作目录
    if (req.method === 'POST' && pathname === '/tasks/update') {
      const body = await readJsonBody(req)
      if (body?.cwd) {
        const check = validateCwd(body.cwd)
        if (!check.ok) return jsonResponse(res, 400, { ok: false, error: check.error })
        body.cwd = check.cwd
      }
      const task = updateTask(body?.id, { name: body?.name, cwd: body?.cwd })
      if (!task) return jsonResponse(res, 404, { ok: false, error: '任务不存在' })
      if (task.error) return jsonResponse(res, 400, { ok: false, error: task.error })
      return jsonResponse(res, 200, { ok: true, task, effectiveCwd: getEffectiveWorkspaceCwd() })
    }

    // POST /tasks/delete —— 删除任务（对话回归该空间默认任务）
    if (req.method === 'POST' && pathname === '/tasks/delete') {
      const body = await readJsonBody(req)
      const result = deleteTask(body?.id)
      return jsonResponse(res, result.ok ? 200 : 400, result)
    }

    return false
  } catch (error) {
    return jsonResponse(res, 500, { ok: false, error: error?.message || 'workspace route failed' })
  }
}
