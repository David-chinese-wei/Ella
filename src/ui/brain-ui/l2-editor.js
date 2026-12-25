/*
 * l2-editor.js —— 右栏模块长按编辑模式
 * ---------------------------------------------------------------------------
 * 长按右栏（面板容器或模块空白区）进入编辑态：
 *   - 每个模块显示拖拽手柄（拖住排序）与隐藏按钮
 *   - 顶部出现「＋ 添加模块」按钮，勾选后可把模块加回来
 *   - HTML5 拖拽排序，带 FLIP 过渡动画
 *   - 顺序 / 显隐持久化到 localStorage
 *   - 音乐模块在检测到播放时自动排到第一位（用户手动拖动后尊重用户顺序）
 *
 * 设计约束：
 *   - 不改任何已有模块内部 DOM / id，AI 通过 window.ellaL2 / window.ellaMedia
 *     对内容的操控完全不受影响。
 *   - 编辑态仅在 body.l2-edit-mode 下生效；退出后一切回归原样。
 */

const STORAGE_KEY = 'ella_l2_layout_v1';
const LONG_PRESS_MS = 560;

const MODULE_META = {
  music:     { label: '正在播放', icon: '♪' },
  heartbeat: { label: '意识心跳', icon: '♥' },
  actionlog: { label: '行动日志', icon: '≡' },
  cognition: { label: '思考与工具', icon: '✦' },
};

function readLayout() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch { return null; }
}

function writeLayout(layout) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layout)); } catch {}
}

export function initL2Editor() {
  const dash = document.getElementById('l2-dashboard');
  const panel = document.getElementById('panel-l2');
  if (!dash || !panel) return;

  // 编辑态工具条
  let toolbar = document.createElement('div');
  toolbar.className = 'l2-edit-toolbar';
  toolbar.setAttribute('data-i18n-ignore', '');
  toolbar.innerHTML = `
    <span class="l2-edit-title">编辑右栏</span>
    <div class="l2-edit-actions">
      <button type="button" class="l2-edit-add" id="l2-edit-add">＋ 添加模块</button>
      <button type="button" class="l2-edit-reset" id="l2-edit-reset">恢复默认</button>
      <button type="button" class="l2-edit-done" id="l2-edit-done">完成</button>
    </div>
    <div class="l2-add-menu" id="l2-add-menu" hidden></div>
  `;

  let editing = false;
  let longPressTimer = null;
  let pressStart = null;
  let draggedEl = null;

  function modules() {
    return [...dash.querySelectorAll('.l2-module[data-l2-module]')];
  }

  // 恢复已保存的顺序 / 显隐
  function applyLayout() {
    const layout = readLayout();
    if (!layout || !Array.isArray(layout.order)) return;
    const byId = new Map(modules().map((m) => [m.dataset.l2Module, m]));
    // 按保存顺序重排（音乐在编辑态下保持顺序；播放置顶由 updateMusicOrder 负责）
    // 关键：只在顺序真的不同时才 appendChild —— 无条件移动 DOM 会重置 arrival 入场动画，
    // 导致 smoke 断言读到动画中间态的 backdrop-filter 值。
    const current = modules().map((m) => m.dataset.l2Module);
    const same = current.length === layout.order.length && current.every((id, i) => id === layout.order[i]);
    if (!same) {
      layout.order.forEach((id) => {
        const el = byId.get(id);
        if (el) dash.appendChild(el);
      });
    }
    if (Array.isArray(layout.hidden)) {
      layout.hidden.forEach((id) => {
        const el = byId.get(id);
        if (el && el.dataset.l2Module !== 'music') el.hidden = true;
      });
    }
  }

  function persistLayout() {
    const order = modules().map((m) => m.dataset.l2Module);
    const hidden = modules().filter((m) => m.hidden).map((m) => m.dataset.l2Module);
    writeLayout({ order, hidden });
  }

  // 音乐播放自动置顶：仅在非编辑态、且用户没有手动拖动过音乐模块时执行
  function updateMusicOrder() {
    if (editing) return;
    const layout = readLayout();
    const music = dash.querySelector('.l2-module[data-l2-module="music"]');
    if (!music || music.hidden) return;
    // 若用户曾手动把音乐模块放在非首位（layout.userMovedMusic），则尊重用户
    if (layout && layout.userMovedMusic) return;
    if (dash.firstElementChild !== music) dash.insertBefore(music, dash.firstElementChild);
  }

  function enterEdit() {
    if (editing) return;
    editing = true;
    document.body.classList.add('l2-edit-mode');
    dash.insertBefore(toolbar, dash.firstElementChild);
    renderAddMenu();
  }

  function exitEdit() {
    if (!editing) return;
    editing = false;
    document.body.classList.remove('l2-edit-mode');
    if (toolbar.parentNode) toolbar.parentNode.removeChild(toolbar);
    persistLayout();
    updateMusicOrder();
  }

  function renderAddMenu() {
    const menu = document.getElementById('l2-add-menu');
    if (!menu) return;
    const hiddenSet = new Set(modules().filter((m) => m.hidden).map((m) => m.dataset.l2Module));
    menu.innerHTML = Object.entries(MODULE_META).map(([id, meta]) => {
      const present = modules().some((m) => m.dataset.l2Module === id);
      const isHidden = hiddenSet.has(id);
      const checked = present && !isHidden;
      return `<label class="l2-add-item ${checked ? 'on' : ''}">
        <input type="checkbox" data-module="${id}" ${checked ? 'checked' : ''}>
        <span class="l2-add-icon">${meta.icon}</span>
        <span class="l2-add-label">${meta.label}</span>
        <span class="l2-add-state">${checked ? '已显示' : '已隐藏'}</span>
      </label>`;
    }).join('');
    menu.querySelectorAll('input[type="checkbox"]').forEach((box) => {
      box.addEventListener('change', () => {
        const el = dash.querySelector(`.l2-module[data-l2-module="${box.dataset.module}"]`);
        if (!el) return;
        el.hidden = !box.checked;
        if (box.checked) {
          // 重新显示时先出现，再由后续 order 决定位置
          el.style.animation = 'musicCardIn 0.35s ease both';
        }
        persistLayout();
        renderAddMenu();
      });
    });
  }

  // 长按检测：按下 560ms 后进入编辑；期间移动超过阈值则取消
  function onPointerDown(e) {
    if (editing) return;
    // 忽略按钮/输入/链接上的长按
    if (e.target.closest('button, input, a, textarea, select')) return;
    pressStart = { x: e.clientX, y: e.clientY };
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      enterEdit();
    }, LONG_PRESS_MS);
  }
  function onPointerMove(e) {
    if (!pressStart || editing) return;
    if (Math.abs(e.clientX - pressStart.x) > 10 || Math.abs(e.clientY - pressStart.y) > 10) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
      pressStart = null;
    }
  }
  function onPointerUp() {
    clearTimeout(longPressTimer);
    longPressTimer = null;
    pressStart = null;
  }

  panel.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerUp, true);

  // 工具条按钮
  toolbar.querySelector('#l2-edit-done')?.addEventListener('click', exitEdit);
  toolbar.querySelector('#l2-edit-reset')?.addEventListener('click', () => {
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    modules().forEach((m) => {
      m.hidden = m.dataset.l2Module === 'music';
      m.style.order = '';
    });
    // 恢复 DOM 默认顺序：music 已在 dashboard 首位
    const music = dash.querySelector('.l2-module[data-l2-module="music"]');
    if (music) dash.insertBefore(music, dash.firstElementChild);
    renderAddMenu();
  });
  toolbar.querySelector('#l2-edit-add')?.addEventListener('click', () => {
    const menu = document.getElementById('l2-add-menu');
    if (menu) menu.hidden = !menu.hidden;
  });

  // 给每个模块注入拖拽手柄（编辑态可见）+ 隐藏按钮
  function decorateModule(el) {
    if (el.querySelector(':scope > .l2-edit-handle')) return;
    const handle = document.createElement('div');
    handle.className = 'l2-edit-handle';
    handle.innerHTML = `<span class="l2-drag" draggable="true" title="拖动排序">⋮⋮</span>
      <button type="button" class="l2-hide" title="隐藏此模块">−</button>`;
    el.appendChild(handle);

    const drag = handle.querySelector('.l2-drag');
    drag.addEventListener('dragstart', (e) => {
      if (!editing) { e.preventDefault(); return; }
      draggedEl = el;
      el.classList.add('l2-dragging');
      try { e.dataTransfer.setData('text/plain', el.dataset.l2Module); e.dataTransfer.effectAllowed = 'move'; } catch {}
    });
    drag.addEventListener('dragend', () => {
      el.classList.remove('l2-dragging');
      draggedEl = null;
      if (el.dataset.l2Module === 'music') {
        const layout = readLayout() || { order: [], hidden: [] };
        layout.userMovedMusic = true;
        writeLayout(layout);
      }
      persistLayout();
    });
    handle.querySelector('.l2-hide')?.addEventListener('click', () => {
      el.hidden = true;
      persistLayout();
      renderAddMenu();
    });
  }
  modules().forEach(decorateModule);

  // 拖拽放置：目标模块
  dash.addEventListener('dragover', (e) => {
    if (!editing || !draggedEl) return;
    e.preventDefault();
    const target = e.target.closest('.l2-module[data-l2-module]');
    if (!target || target === draggedEl) return;
    const rect = target.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    dash.insertBefore(draggedEl, before ? target : target.nextSibling);
  });
  dash.addEventListener('drop', (e) => { if (editing) e.preventDefault(); });

  // Esc 退出编辑
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editing) exitEdit();
  });

  // 音乐播放事件：自动置顶
  window.addEventListener('ella:music-mode', (e) => {
    if (e?.detail?.active) setTimeout(updateMusicOrder, 0);
  });

  // 首次进入时应用已保存布局
  applyLayout();

  // 对外 API：保持 AI 可操控（模块级增删显隐不破坏内容 API）
  window.ellaL2Editor = {
    enter: enterEdit,
    exit: exitEdit,
    isEditing: () => editing,
    showModule(id) {
      const el = dash.querySelector(`.l2-module[data-l2-module="${id}"]`);
      if (!el) return false;
      el.hidden = false;
      persistLayout();
      renderAddMenu();
      return true;
    },
    hideModule(id) {
      const el = dash.querySelector(`.l2-module[data-l2-module="${id}"]`);
      if (!el || id === 'music') return false;
      el.hidden = true;
      persistLayout();
      renderAddMenu();
      return true;
    },
    listModules: () => modules().map((m) => ({ id: m.dataset.l2Module, label: m.dataset.l2Label, hidden: m.hidden })),
  };
}
