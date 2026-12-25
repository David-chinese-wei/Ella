// 并行任务运行状态接口
import { jsonResponse, readJsonBody } from '../utils.js'
import {
  cancelTask,
  clearFinishedTasks,
  finishTask,
  listTasksRuntime,
  startTask,
  updateTask,
} from '../../task-runtime.js'

export async function handleTaskRuntimeRoutes(req, res, url) {
  if (url.pathname !== '/tasks/runtime') return false

  if (req.method === 'GET') {
    jsonResponse(res, 200, {
      ok: true,
      tasks: listTasksRuntime({ includeFinished: url.searchParams.get('include_finished') !== '0' }),
    })
    return true
  }

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const action = String(body?.action || '').trim().toLowerCase()
      let result = null
      if (action === 'start') result = startTask(body)
      else if (action === 'update') result = updateTask(body.id, body)
      else if (action === 'finish') result = finishTask(body.id, { ok: body.ok !== false, detail: body.detail, error: body.error })
      else if (action === 'cancel') result = cancelTask(body.id)
      else if (action === 'clear_finished') result = clearFinishedTasks()
      else return jsonResponse(res, 400, { ok: false, error: 'unknown action' })
      jsonResponse(res, 200, { ok: true, task: result, tasks: listTasksRuntime() })
    } catch (err) {
      jsonResponse(res, 400, { ok: false, error: err?.message || 'invalid body' })
    }
    return true
  }
  return false
}
