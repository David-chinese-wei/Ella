'use strict';
/* ============================================================
 * hudlog.js — 独立调试日志面板（排查"AI 说成功但粒子没动/有几率成功"）
 *
 * 目的：把「消息到达 → 造型执行 → 完成/被关闭」全过程可视化，
 * 一眼判断粒子造型失败卡在哪一环。纯 HUD 前端，不依赖原生。
 *
 * 用法：window.JVLOG.add(cat, msg)
 *   cat: MSG | PARTICLE | AUTO | ERR | SYS
 * UI：右下角 🐞 按钮展开/收起；面板内「复制」「清空」。
 * ============================================================ */
(function () {
  if (window.__JARVIS_HUDLOG__) return;
  window.__JARVIS_HUDLOG__ = true;

  const CAP = 300;
  const logs = [];               // { t, cat, msg }
  let open = false, panel = null, bodyEl = null, badge = null;

  const CAT_COLOR = {
    MSG: '#7FDBFF',       // 收到的消息
    PARTICLE: '#8CE99A',  // 粒子造型生命周期
    AUTO: '#FFC27A',      // 自动关闭/休眠
    ERR: '#FF8A8A',       // 错误
    SYS: '#B0C4CD'        // 系统
  };

  function fmtTime() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0');
  }

  function add(cat, msg) {
    try {
      const c = String(cat || 'SYS').toUpperCase();
      const text = String(msg == null ? '' : msg);
      logs.push({ t: fmtTime(), cat: c, msg: text });
      if (logs.length > CAP) logs.splice(0, logs.length - CAP);
      renderLine(logs[logs.length - 1]);
      // 计数红点
      if (!open && badge) {
        const n = Math.min(99, logs.length);
        badge.textContent = '🐞 ' + n;
      }
      // 同时输出到 console，方便 logcat/桌面调试
      try { console.log('[JVLOG][' + c + '] ' + text); } catch (_) {}
    } catch (_) {}
  }

  function renderLine(entry) {
    if (!bodyEl) return;
    const row = document.createElement('div');
    row.style.cssText = 'margin:0 0 4px;line-height:1.45;word-break:break-all;';
    const color = CAT_COLOR[entry.cat] || '#B0C4CD';
    const ts = document.createElement('span');
    ts.textContent = entry.t + ' ';
    ts.style.color = '#5E7C8A';
    const tag = document.createElement('span');
    tag.textContent = '[' + entry.cat + '] ';
    tag.style.color = color;
    tag.style.fontWeight = '700';
    const txt = document.createElement('span');
    txt.textContent = entry.msg;
    txt.style.color = '#C8DEE8';
    row.appendChild(ts); row.appendChild(tag); row.appendChild(txt);
    bodyEl.appendChild(row);
    while (bodyEl.childNodes.length > CAP) bodyEl.removeChild(bodyEl.firstChild);
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function rebuild() {
    if (!bodyEl) return;
    bodyEl.innerHTML = '';
    for (const e of logs) renderLine(e);
  }

  function toggle() {
    open = !open;
    if (panel) panel.style.display = open ? 'flex' : 'none';
    if (badge && open) badge.textContent = '🐞';
    if (open) rebuild();
  }

  function copyAll() {
    const text = logs.map((e) => e.t + ' [' + e.cat + '] ' + e.msg).join('\n') || '（无日志）';
    let done = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => { toast('已复制 ' + logs.length + ' 条'); done = true; }).catch(() => {});
      }
    } catch (_) {}
    if (!done) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); document.body.removeChild(ta);
        toast('已复制 ' + logs.length + ' 条');
      } catch (_) { toast('复制失败，请手动选择'); }
    }
    // 同时把全文写入全局，原生/桌面脚本可取
    window.__JARVIS_HUDLOG_TEXT__ = text;
  }

  function clear() {
    logs.length = 0;
    if (bodyEl) bodyEl.innerHTML = '';
    if (badge) badge.textContent = '🐞';
    toast('已清空');
  }

  function toast(s) {
    try {
      const t = document.createElement('div');
      t.textContent = s;
      t.style.cssText = 'position:absolute;left:50%;top:6px;transform:translateX(-50%);background:rgba(6,20,30,.95);color:#bfe9ff;padding:6px 14px;border-radius:16px;font:12px ui-monospace,monospace;z-index:5;';
      if (panel) panel.appendChild(t);
      setTimeout(() => { try { panel && panel.removeChild(t); } catch (_) {} }, 1500);
    } catch (_) {}
  }

  function build() {
    if (document.getElementById('jvlogBadge')) return;
    // 悬浮徽章
    badge = document.createElement('button');
    badge.id = 'jvlogBadge';
    badge.type = 'button';
    badge.textContent = '🐞';
    badge.setAttribute('aria-label', '打开调试日志');
    badge.style.cssText = 'position:fixed;right:calc(10px + env(safe-area-inset-right,0px));bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:1400;' +
      'padding:7px 10px;border:1px solid rgba(127,219,255,.45);border-radius:18px;background:rgba(6,20,30,.82);color:#bfe9ff;' +
      'font:600 12px/1 ui-monospace,monospace;cursor:pointer;backdrop-filter:blur(8px);';
    badge.addEventListener('click', toggle);
    document.body.appendChild(badge);

    // 日志面板
    panel = document.createElement('div');
    panel.id = 'jvlogPanel';
    panel.style.cssText = 'position:fixed;right:calc(10px + env(safe-area-inset-right,0px));bottom:calc(126px + env(safe-area-inset-bottom,0px));' +
      'width:min(440px, calc(100vw - 20px));height:min(52vh, 420px);z-index:1400;display:none;flex-direction:column;' +
      'background:rgba(4,14,22,.94);border:1px solid rgba(127,219,255,.35);border-radius:12px;' +
      'box-shadow:0 8px 40px rgba(0,0,0,.55);backdrop-filter:blur(10px);overflow:hidden;';
    panel.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid rgba(127,219,255,.2);">' +
        '<b style="color:#bfe9ff;font:600 12px ui-monospace,monospace;letter-spacing:.1em;">🐞 调试日志</b>' +
        '<span style="flex:1"></span>' +
        '<button data-act="copy" style="cursor:pointer;color:#8CE99A;background:none;border:1px solid rgba(140,233,154,.4);border-radius:10px;padding:3px 9px;font:11px ui-monospace,monospace;">复制</button>' +
        '<button data-act="clear" style="cursor:pointer;color:#FFC27A;background:none;border:1px solid rgba(255,194,122,.4);border-radius:10px;padding:3px 9px;font:11px ui-monospace,monospace;">清空</button>' +
        '<button data-act="close" style="cursor:pointer;color:#FF8A8A;background:none;border:1px solid rgba(255,138,138,.4);border-radius:10px;padding:3px 9px;font:11px ui-monospace,monospace;">✕</button>' +
      '</div>' +
      '<div id="jvlogBody" style="flex:1;overflow-y:auto;padding:8px 10px;font:11px/1.45 ui-monospace,monospace;"></div>';
    document.body.appendChild(panel);
    bodyEl = panel.querySelector('#jvlogBody');
    panel.querySelector('[data-act="copy"]').addEventListener('click', copyAll);
    panel.querySelector('[data-act="clear"]').addEventListener('click', clear);
    panel.querySelector('[data-act="close"]').addEventListener('click', toggle);

    add('SYS', 'HUD 日志面板就绪');
  }

  window.JVLOG = {
    add: add,
    clear: clear,
    copy: copyAll,
    toggle: toggle,
    text: () => logs.map((e) => e.t + ' [' + e.cat + '] ' + e.msg).join('\n')
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
