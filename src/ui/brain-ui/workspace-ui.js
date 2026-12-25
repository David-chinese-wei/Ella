// 工作空间 + 任务切换器 UI（对齐正经 Agent 的两层模型）
//   workspace = 工作目录 / 项目；每个 workspace 下有多个 task（独立会话上下文）。
//   切换 workspace 或 task 后派发事件，由 app.js 触发聊天区与左栏的上下文重载。
// 依赖后端 /workspaces、/tasks REST + window.ella.pickWorkspaceFolder（Electron 原生选目录）
import { API } from './api-client.js'

export async function initWorkspaceUI() {
  const chip = document.getElementById('workspace-chip')
  const nameEl = document.getElementById('workspace-chip-name')
  const popover = document.getElementById('workspace-popover')
  if (!chip || !popover) return

  let state = { workspaces: [], activeId: 0, active: null, activeTaskId: 0, activeTask: null }
  let expandedWorkspaceId = null // 当前展开任务列表的空间

  async function refresh() {
    try {
      const res = await fetch(`${API}/workspaces`, { cache: 'no-store' })
      const data = await res.json()
      if (data?.ok) {
        state = data
        if (expandedWorkspaceId == null) expandedWorkspaceId = state.activeId || state.active?.id || 1
        renderChip()
      }
    } catch (e) {
      console.warn('[workspace] refresh failed', e)
    }
  }

  function activeTaskLabel() {
    return state.activeTask?.name || '默认任务'
  }

  function renderChip() {
    if (nameEl) {
      const ws = state.active?.name || '默认空间'
      nameEl.textContent = `${ws} · ${activeTaskLabel()}`
    }
    chip?.classList.toggle('has-folder', !!(state.effectiveCwd || state.active?.cwd))
    if (chip) chip.title = state.effectiveCwd
      ? `切换工作空间 / 管理任务\n当前工作目录：${state.effectiveCwd}`
      : '切换工作空间 / 管理任务'
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]))
  }

  function tasksHtml(ws) {
    const tasks = Array.isArray(ws.tasks) ? ws.tasks : []
    return tasks.map(task => `
      <div class="ws-task ${task.id === state.activeTaskId || (!state.activeTaskId && task.id === 1) ? 'active' : ''}"
           data-action="activate-task" data-id="${task.id}" data-ws="${ws.id}">
        <span class="ws-task-dot"></span>
        <span class="ws-task-name">${esc(task.name)}</span>
        <button class="ws-rename" data-action="rename-task" data-id="${task.id}" data-ws="${ws.id}" type="button" title="重命名任务">✎</button>
        <button class="ws-rename" data-action="task-cwd" data-id="${task.id}" data-ws="${ws.id}" type="button" title="设置该任务的工作目录">📁</button>
        ${tasks.length > 1 ? `<button class="ws-task-del" data-action="delete-task" data-id="${task.id}" type="button" title="删除任务">×</button>` : ''}
      </div>
    `).join('')
  }

  function renderPopover() {
    const rows = state.workspaces.map(ws => {
      const isActive = ws.id === state.activeId || (!state.activeId && ws.id === 1)
      const expanded = expandedWorkspaceId === ws.id || (expandedWorkspaceId == null && isActive)
      return `
        <div class="ws-item ${isActive ? 'active' : ''}" data-action="activate-workspace" data-id="${ws.id}">
          <span class="ws-dot"></span>
          <span class="ws-info">
            <span class="ws-name">${esc(ws.name)}</span>
            <span class="ws-cwd">${ws.cwd ? esc(ws.cwd) : '沙盒默认目录'}</span>
          </span>
          ${ws.id === 1 ? '<span class="ws-tag">默认</span>' : `<span class="ws-tools"><button class="ws-rename" data-action="rename-workspace" data-id="${ws.id}" type="button" title="重命名空间">✎</button><button class="ws-del" data-action="delete-workspace" data-id="${ws.id}" type="button" title="删除空间">×</button></span>`}
        </div>
        ${expanded ? `
          <div class="ws-task-list" data-ws="${ws.id}">
            <div class="ws-task-head">
              <span>任务 · 独立上下文</span>
              <button class="ws-task-new" data-action="new-task" data-ws="${ws.id}" type="button">＋ 新建任务</button>
            </div>
            ${tasksHtml(ws) || '<div class="ws-empty">暂无任务</div>'}
          </div>
        ` : ''}
      `
    }).join('')

    popover.innerHTML = `
      <div class="ws-head">
        <span>工作空间 · 多任务</span>
        <button class="ws-close" data-action="close" type="button">×</button>
      </div>
      <div class="ws-cwd-bar" title="当前任务实际工作目录">📁 ${esc(state.effectiveCwd || '默认沙盒目录（C盘）')}</div>
      <div class="ws-list">${rows || '<div class="ws-empty">暂无空间</div>'}</div>
      <div class="ws-parallel">
        <div class="ws-parallel-head"><span>并行任务</span><button class="ws-parallel-clear" data-action="clear-tasks" type="button">清除已完成</button></div>
        <div class="ws-parallel-list" id="ws-parallel-list"></div>
      </div>
      <div class="ws-actions">
        <button class="ws-new" data-action="new-workspace" type="button">＋ 新建空间</button>
      </div>
    `
    popover.hidden = false
    loadRuntimeTasks()
  }

  const RT_STATUS = { running: '运行中', completed: '已完成', failed: '失败', cancelled: '已取消' }
  async function loadRuntimeTasks() {
    const holder = document.getElementById('ws-parallel-list')
    if (!holder) return
    try {
      const res = await fetch(`${API}/tasks/runtime`, { cache: 'no-store' })
      const data = await res.json()
      if (!data?.ok) return
      holder.replaceChildren()
      const tasks = Array.isArray(data.tasks) ? data.tasks : []
      if (!tasks.length) {
        holder.innerHTML = '<div class="ws-empty">暂无并行任务</div>'
        return
      }
      for (const task of tasks) {
        const row = document.createElement('div')
        row.className = `rt-task rt-${esc(task.status || 'running')}`
        row.innerHTML = `<div class="rt-top"><span class="rt-dot"></span><span class="rt-name">${esc(task.name || task.id)}</span><span class="rt-status">${RT_STATUS[task.status] || task.status || ''}</span></div>`
          + `<div class="rt-bar"><div class="rt-fill" style="width:${Math.max(0, Math.min(100, Number(task.progress) || 0))}%"></div></div>`
          + (task.detail ? `<div class="rt-detail">${esc(task.detail)}</div>` : '')
        holder.appendChild(row)
      }
    } catch {}
  }

  async function api(path, body) {
    const res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    })
    return res.json()
  }

  async function pickFolder() {
    if (window.ella?.pickWorkspaceFolder) {
      const r = await window.ella.pickWorkspaceFolder()
      if (r?.canceled) return null
      return r?.path || null
    }
    const p = await askText('工作目录', '输入工作目录绝对路径（留空用沙盒默认）:', '')
    // 区分「用户取消」(null) 与「留空用默认」('')：askText 留空确认时 resolve('')，
    // 不能把它转成 null，否则新建流程会被静默当作取消（提示语明明写着可留空）。
    if (p === null) return null
    return p
  }

  // Electron 不支持 window.prompt/confirm/alert（返回 null / 不显示），
  // 之前"新建空间"因此静默失败、无任何反馈。这里用应用内弹窗替代。
  function askText(title, label, defaultValue = '', { confirmText = '确定', cancelText = '取消' } = {}) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div')
      overlay.className = 'ws-modal-overlay'
      Object.assign(overlay.style, {
        position: 'fixed', inset: '0', zIndex: '99999', display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,.45)', backdropFilter: 'blur(4px)',
      })
      const box = document.createElement('div')
      box.className = 'ws-modal-box'
      Object.assign(box.style, {
        width: 'min(360px, 90vw)', padding: '20px', borderRadius: '16px',
        background: 'var(--ella-glass-bg-strong, rgba(255,255,255,.94))',
        color: 'var(--ella-glass-ink, var(--ink))',
        border: '1px solid var(--ella-glass-border, var(--line))',
        boxShadow: 'var(--ella-glass-shadow, 0 12px 48px rgba(0,0,0,.3))',
        font: '14px/1.5 system-ui, sans-serif',
      })
      const h = document.createElement('div')
      h.textContent = title
      Object.assign(h.style, { fontWeight: '700', fontSize: '16px', marginBottom: '6px', color: 'var(--ella-glass-ink, var(--ink))' })
      const lab = document.createElement('div')
      lab.textContent = label
      Object.assign(lab.style, { opacity: '.72', fontSize: '12px', marginBottom: '12px', color: 'var(--ella-glass-dim, var(--ink2))' })
      const input = document.createElement('input')
      input.type = 'text'; input.value = defaultValue || ''
      Object.assign(input.style, {
        width: '100%', boxSizing: 'border-box', padding: '9px 12px', fontSize: '14px',
        borderRadius: '10px', border: '1px solid var(--ella-glass-input-border, var(--line-strong))',
        background: 'var(--ella-glass-input, var(--panel))',
        color: 'var(--ella-glass-ink, var(--ink))', outline: 'none',
        colorScheme: document.body.dataset.theme === 'arctic' || document.body.dataset.theme === 'sand' ? 'light' : 'dark',
      })
      const actions = document.createElement('div')
      Object.assign(actions.style, { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' })
      const mkBtn = (text, primary, onClick) => {
        const b = document.createElement('button')
        b.type = 'button'; b.textContent = text
        if (primary) b.className = 'ws-modal-primary'
        Object.assign(b.style, {
          padding: '7px 16px', borderRadius: '10px', cursor: 'pointer', fontSize: '13px',
          border: primary ? '0' : '1px solid var(--ella-glass-input-border, var(--line-strong))',
          background: primary ? 'var(--ella-glass-accent, var(--accent))' : 'var(--ella-glass-input, transparent)',
          color: primary ? 'var(--ella-glass-accent-ink, #fff)' : 'var(--ella-glass-ink, var(--ink))',
          fontWeight: primary ? '600' : '400',
        })
        b.addEventListener('click', onClick)
        return b
      }
      const done = (val) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(val) }
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); done(null) }
        else if (e.key === 'Enter') { e.preventDefault(); done(input.value.trim()) }
      }
      actions.appendChild(mkBtn(cancelText, false, () => done(null)))
      actions.appendChild(mkBtn(confirmText, true, () => done(input.value.trim())))
      box.append(h, lab, input, actions)
      overlay.appendChild(box)
      document.body.appendChild(overlay)
      document.addEventListener('keydown', onKey)
      setTimeout(() => { input.focus(); input.select() }, 0)
    })
  }

  function askConfirm(message) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div')
      Object.assign(overlay.style, {
        position: 'fixed', inset: '0', zIndex: '99999', display: 'flex',
        alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.45)', backdropFilter: 'blur(4px)',
      })
      const box = document.createElement('div')
      Object.assign(box.style, {
        width: 'min(340px, 90vw)', padding: '20px', borderRadius: '16px',
        background: 'var(--glass-panel, rgba(255,255,255,.94))', color: 'var(--ink, #1a2b3a)',
        boxShadow: '0 12px 48px rgba(0,0,0,.3)', font: '14px/1.5 system-ui, sans-serif',
      })
      const msg = document.createElement('div'); msg.textContent = message; msg.style.marginBottom = '16px'
      const actions = document.createElement('div')
      Object.assign(actions.style, { display: 'flex', justifyContent: 'flex-end', gap: '8px' })
      const done = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(v) }
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(false) } else if (e.key === 'Enter') { e.preventDefault(); done(true) } }
      const mk = (text, primary, v) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = text
        Object.assign(b.style, {
          padding: '7px 16px', borderRadius: '10px', cursor: 'pointer', fontSize: '13px',
          border: primary ? 'none' : '1px solid rgba(120,150,180,.5)',
          background: primary ? 'linear-gradient(135deg,#4a90d9,#357abd)' : 'transparent',
          color: primary ? '#fff' : 'inherit',
        })
        b.addEventListener('click', () => done(v)); return b
      }
      actions.append(mk('取消', false, false), mk('确定', true, true))
      box.append(msg, actions); overlay.appendChild(box); document.body.appendChild(overlay)
      document.addEventListener('keydown', onKey)
    })
  }

  function toast(message, ok = true) {
    let el = document.getElementById('ws-toast')
    if (!el) {
      el = document.createElement('div'); el.id = 'ws-toast'
      Object.assign(el.style, {
        position: 'fixed', left: '50%', bottom: '32px', transform: 'translateX(-50%)',
        zIndex: '100000', padding: '10px 20px', borderRadius: '20px', fontSize: '13px',
        color: '#fff', boxShadow: '0 6px 24px rgba(0,0,0,.25)', transition: 'opacity .3s', pointerEvents: 'none',
      })
      document.body.appendChild(el)
    }
    el.textContent = message
    el.style.background = ok ? 'rgba(46,160,100,.92)' : 'rgba(200,70,70,.92)'
    el.style.opacity = '1'
    clearTimeout(el._t)
    el._t = setTimeout(() => { el.style.opacity = '0' }, 2400)
  }

  function changed(kind) {
    window.dispatchEvent(new CustomEvent('ella:workspace-changed', {
      detail: { kind, workspaceId: state.activeId, taskId: state.activeTaskId },
    }))
  }

  popover.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]')
    if (!btn) return
    const action = btn.dataset.action
    const id = Number(btn.dataset.id)
    const wsId = Number(btn.dataset.ws)
    try {
      if (action === 'clear-tasks') { await api('/tasks/runtime', { action: 'clear_finished' }); await loadRuntimeTasks(); return }

      if (action === 'close') { popover.hidden = true; return }

      if (action === 'activate-workspace') {
        expandedWorkspaceId = id
        await api('/workspaces/activate', { id })
        await refresh()
        renderPopover()
        // 只切换/展开工作空间，不自动回缩：用户还要继续点任务或手动关闭
        changed('workspace')
        return
      }

      if (action === 'delete-workspace') {
        e.stopPropagation()
        if (!await askConfirm('删除该空间？对话会回归默认空间，不会丢失。')) return
        const r = await api('/workspaces/delete', { id })
        if (r && r.ok === false) { toast(r.error || '删除失败', false); return }
        await refresh()
        renderPopover()
        toast('空间已删除')
        return
      }

      if (action === 'rename-workspace') {
        e.stopPropagation()
        const ws = (state.workspaces || []).find(w => w.id === id)
        const name = await askText('重命名空间', '输入新的空间名称:', ws?.name || '')
        if (!name) return
        const r = await api('/workspaces/update', { id, name })
        if (r?.ok) { await refresh(); renderPopover(); toast('已重命名') }
        else toast(r?.error || '重命名失败', false)
        return
      }

      if (action === 'new-workspace') {
        // 选文件夹 → 二次命名（默认预填文件夹名，可改）→ 创建并激活。
        // 注意：Electron 不支持 window.prompt（返回 null 且不显示），必须用应用内弹窗 askText。
        const folder = await pickFolder()
        if (folder === null) return // 用户取消

        const folderName = folder ? (folder.split(/[\\/]/).filter(Boolean).pop() || '') : ''
        const name = await askText('新建工作空间', '给这个空间起个名字:', folderName || '新空间')
        if (!name) return

        // 重复打开同一文件夹 → 直接复用并切过去，不新建重复工作区。
        const norm = (p) => String(p || '').replace(/[\\/]+$/, '').toLowerCase()
        const existing = folder
          ? (state.workspaces || []).find(w => w.cwd && norm(w.cwd) === norm(folder))
          : null
        if (existing) {
          await api('/workspaces/activate', { id: existing.id })
          expandedWorkspaceId = existing.id
          await refresh()
          renderPopover()
          changed('workspace')
          toast('✓ 已切换到「' + existing.name + '」')
          return
        }

        const result = await api('/workspaces', { name, cwd: folder || '' })
        if (result?.ok) {
          expandedWorkspaceId = result.workspace.id
          await api('/workspaces/activate', { id: result.workspace.id })
          await refresh()
          renderPopover()
          changed('workspace')
          toast('✓ 已创建并切换到「' + name + '」')
        } else {
          toast('创建失败：' + (result?.error || '未知错误'), false)
        }
        return
      }

      if (action === 'activate-task') {
        await api('/tasks/activate', { id })
        await refresh()
        popover.hidden = true
        changed('task')
        return
      }

      if (action === 'new-task') {
        const name = await askText('新建任务', '给这个任务起个名字:', '新会话')
        if (!name) return
        const result = await api('/tasks', { workspaceId: wsId, name })
        if (result?.ok) {
          await api('/tasks/activate', { id: result.task.id })
          await refresh()
          renderPopover()
          changed('task')
          toast('✓ 已创建任务「' + name + '」')
        } else {
          toast('创建任务失败：' + (result?.error || '未知错误'), false)
        }
        return
      }

      if (action === 'task-cwd') {
        e.stopPropagation()
        const picked = await pickFolder()
        if (picked === null) return
        const result = await api('/tasks/update', { id, cwd: picked })
        if (result?.ok) {
          await refresh()
          renderPopover()
          toast(picked ? '✓ 已设置任务工作目录' : '✓ 已恢复继承空间目录')
        } else {
          toast('设置失败：' + (result?.error || '未知错误'), false)
        }
        return
      }

      if (action === 'rename-task') {
        e.stopPropagation()
        const ws = (state.workspaces || []).find(w => w.id === wsId) || {}
        const task = (ws.tasks || []).find(t => t.id === id)
        const name = await askText('重命名任务', '输入新的任务名称:', task?.name || '')
        if (!name) return
        const result = await api('/tasks/rename', { id, name })
        if (result?.ok) {
          await refresh()
          renderPopover()
          toast('✓ 任务已重命名')
        } else {
          toast('重命名失败：' + (result?.error || '未知错误'), false)
        }
        return
      }

      if (action === 'delete-task') {
        e.stopPropagation()
        if (!await askConfirm('删除该任务？对话会回归该空间默认任务，不会丢失。')) return
        const result = await api('/tasks/delete', { id })
        if (!result?.ok) { toast(result?.error || '删除失败', false); return }
        await refresh()
        renderPopover()
        toast('任务已删除')
        return
      }
    } catch (err) {
      console.warn('[workspace] action failed', err)
    }
  })

  chip.addEventListener('click', (e) => {
    e.stopPropagation()
    if (popover.hidden) { renderPopover() } else { popover.hidden = true }
  })
  document.addEventListener('click', (e) => {
    // 弹出命名/确认框、编辑器或设置面板时不要回缩工作空间列表
    if (document.querySelector('.ws-modal-overlay')) return
    if (!popover.hidden && !popover.contains(e.target) && !chip.contains(e.target)) popover.hidden = true
  })

  window.addEventListener('ella:task-runtime', () => { if (!popover.hidden) loadRuntimeTasks() })
  setInterval(() => { if (!popover.hidden) loadRuntimeTasks() }, 3000)
  await refresh()
}

// 供 app.js 初始化调用
if (typeof window !== 'undefined') window.initWorkspaceUI = initWorkspaceUI
