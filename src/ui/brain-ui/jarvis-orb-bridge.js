/* 融合版：Brain UI 左栏「贾维斯粒子云」桥接
 * 职责：
 *  1) 折叠/展开粒子云卡片
 *  2) 人格切换（Ella ⇄ 贾维斯）：调用 /settings/persona，并把新名字广播到全 UI
 *  3) iframe ↔ 宿主 postMessage：造型/缩放/主题/暂停/唤醒；AI 粒子指令下行
 *  4) 主题联动：Ella亮色主题 → 粒子云 embed-light
 * 本模块无其它依赖，import 后调用 initJarvisOrbBridge() 一次即可。
 */
import { API } from './api-client.js'

const PERSONA_LABEL = { ella: 'Ella', jarvis: '贾维斯' }

export function initJarvisOrbBridge() {
  const card = document.getElementById('jarvis-orb-card')
  const frame = document.getElementById('jarvis-orb-frame')
  const collapseBtn = document.getElementById('orb-collapse-btn')
  const personaBtn = document.getElementById('orb-persona-btn')

  // ---- 折叠 ----
  collapseBtn?.addEventListener('click', () => {
    if (!card) return
    const collapsed = card.classList.toggle('orb-collapsed')
    collapseBtn.textContent = collapsed ? '▸' : '▾'
    if (!collapsed && frame?.contentWindow) {
      try { frame.contentWindow.postMessage({ __jarvis: 1, action: 'wake' }, '*') } catch (_) {}
    }
  })

  // ---- 人格切换 ----
  function refreshPersonaLabel(active) {
    if (personaBtn) personaBtn.textContent = PERSONA_LABEL[active] || 'Ella'
  }
  // 初始读一次（GET /settings 已在别处加载，这里独立读取仅取 persona.active）
  fetch(`${API}/settings`).then(r => r.json()).then(data => {
    refreshPersonaLabel(data?.persona?.active)
  }).catch(() => {})

  // 设置页人格切换后派发此事件，同步粒子云卡片的 Ella/贾维斯 按钮
  window.addEventListener('ella:persona-changed', (e) => {
    refreshPersonaLabel(e?.detail?.persona)
  })

  personaBtn?.addEventListener('click', async () => {
    const current = personaBtn.textContent.trim()
    const next = current === 'Ella' ? 'jarvis' : 'ella'
    personaBtn.disabled = true
    try {
      const res = await fetch(`${API}/settings/persona`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ persona: next }),
      })
      const data = await res.json()
      if (data?.ok) {
        refreshPersonaLabel(data?.persona?.active || next)
        const name = data?.agent_name || PERSONA_LABEL[next]
        // 通知原生 UI 全量更新显示名（顶栏品牌、消息标签等）
        window.dispatchEvent(new CustomEvent('ella:agent-name', { detail: { name } }))
        if (window.ella?.setAgentName) { try { window.ella.setAgentName(name) } catch (_) {} }
      }
    } catch (err) {
      console.warn('[jarvis-orb] persona switch failed:', err?.message || err)
    } finally { personaBtn.disabled = false }
  })

  // ---- 预设/内容显示时自动全屏（对齐手机端 fullcloud + presetResetBtn 逻辑）----
  // iframe（embed 模式）通知 shapeChanged(value)：非空=显示预设/内容 → 粒子云卡片放大铺满主界面；
  // 空=复位 → 恢复左栏卡片。关闭按钮 / Esc 退出时回发 reset 给 iframe，闭环到 PRESETS.reset()。
  // 注：embed.js 内 PRESETS.show 也会给 iframe 自身加 fullcloud（三栏已 display:none，无副作用）。
  let exitFullBtn = null;
  function ensureExitFullBtn() {
    if (exitFullBtn) return exitFullBtn;
    exitFullBtn = document.createElement('button');
    exitFullBtn.type = 'button';
    exitFullBtn.id = 'orb-exit-fullscreen';
    exitFullBtn.className = 'jarvis-orb-btn';
    exitFullBtn.textContent = '✕ 退出全屏';
    exitFullBtn.title = '退出粒子云全屏，恢复常驻粒子云';
    exitFullBtn.setAttribute('aria-label', '退出粒子云全屏');
    const exit = (ev) => {
      if (ev) { ev.stopPropagation(); ev.preventDefault(); }
      setOrbFullscreen(false);
      try { frame?.contentWindow?.postMessage({ __jarvis: 1, action: 'reset' }, '*'); } catch (_) {}
    };
    exitFullBtn.addEventListener('click', exit);
    exitFullBtn._exit = exit;
    document.body.appendChild(exitFullBtn);
    return exitFullBtn;
  }
  // 全屏时把卡片临时挂到 <body> 下：原父级 .panel 有 backdrop-filter（液态玻璃），
  // 会创建 containing block 让 position:fixed 相对面板而非视口，导致全屏被裁在左栏。
  // 脱离该祖先后 fixed 才是真·铺满视口；退出时插回原位，DOM 顺序保持不变。
  let orbHomeParent = null, orbHomeNext = null;
  function setOrbFullscreen(on) {
    if (!card) return;
    if (on) {
      if (!card.classList.contains('orb-fullscreen')) {
        orbHomeParent = card.parentElement;
        orbHomeNext = card.nextSibling;
        document.body.appendChild(card);
      }
      card.classList.add('orb-fullscreen');
    } else {
      card.classList.remove('orb-fullscreen');
      // 挂回原父级原位（无论是否由本模块触发的全屏，都恢复结构）
      if (orbHomeParent) {
        try {
          if (orbHomeNext && orbHomeNext.parentNode === orbHomeParent) orbHomeParent.insertBefore(card, orbHomeNext);
          else orbHomeParent.appendChild(card);
        } catch (_) { /* 原父级异常时保持当前位置 */ }
        orbHomeParent = null; orbHomeNext = null;
      }
    }
    const btn = ensureExitFullBtn();
    btn.classList.toggle('on', !!on);
    if (on) {
      // 全屏后容器尺寸变化，唤醒 iframe 重算画布尺寸 + 恢复渲染
      try { frame?.contentWindow?.postMessage({ __jarvis: 1, action: 'wake' }, '*'); } catch (_) {}
      setTimeout(() => { try { frame?.contentWindow?.postMessage({ __jarvis: 1, action: 'wake' }, '*'); } catch (_) {} }, 420);
    }
  }
  // Esc 退出全屏（浏览器原生全屏之外，CSS 全屏也要能用键盘退出）
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && card && card.classList.contains('orb-fullscreen') && exitFullBtn) {
      if (typeof exitFullBtn._exit === 'function') exitFullBtn._exit(null);
    }
  });

  // ---- iframe 消息（子 → 父）----
  window.addEventListener('message', (e) => {
    const d = e?.data
    if (!d || d.__jarvis !== 1) return
    switch (d.event) {
      case 'ready':
        console.log('[jarvis-orb] particle cloud ready, shapes:', (d.shapes || []).length)
        // 主题同步
        if (frame?.contentWindow) {
          const light = document.body.dataset.theme === 'arctic' || document.body.dataset.theme === 'sand'
          try { frame.contentWindow.postMessage({ __jarvis: 1, action: 'theme', value: light ? 'light' : 'dark' }, '*') } catch (_) {}
        }
        break
      case 'shapeChanged':
        // 显示预设/指定内容 → 全屏；复位（value 为空）→ 退出全屏
        setOrbFullscreen(!!d.value)
        break
      case 'scale':
      case 'theme':
        // 可在此记录状态/上报；当前仅日志
        break
      default: break
    }
  })

  // ---- 真实语音音量 → 粒子云跳动（子 ← 父）----
  // voice-panel.js 每帧把 TTS 实时音量（voice-core.js 的 RMS，Ella识别逻辑残留）
  // dispatch 成 ella:orb-level；这里转发给 iframe 驱动粒子云随真实语音起伏。
  // 只转发数值，不做节流：iframe 侧带时间戳 + loop.js 200ms 新鲜度判断即可。
  window.addEventListener('ella:orb-level', (e) => {
    const level = e?.detail?.level;
    if (!isFinite(level) || !frame?.contentWindow) return;
    try { frame.contentWindow.postMessage({ __jarvis: 1, action: 'level', value: level }, '*'); } catch (_) {}
  })

  // ---- 当前播放音乐下行（子 ← 父）----
  // media-modes.js 在切歌/播放/暂停时 dispatch ella:now-playing（并写 localStorage），
  // 这里转发给左栏粒子云 iframe，驱动 music.js 的"音乐"造型显示真实曲目。
  window.addEventListener('ella:now-playing', (e) => {
    const payload = e && e.detail;
    if (!payload || !frame?.contentWindow) return;
    try { frame.contentWindow.postMessage({ __jarvis: 1, action: 'music', value: payload }, '*'); } catch (_) {}
  })

  // ---- 音乐节拍下行（子 ← 父）：让粒子云球体随正在播放的音乐鼓点跳动 ----
  window.addEventListener('ella:music-beat', (e) => {
    const strength = e?.detail?.strength;
    if (!isFinite(strength) || !frame?.contentWindow) return;
    try {
      frame.contentWindow.postMessage(
        { __jarvis: 1, action: 'beat', value: { strength, mode: e.detail.mode || 'analyser', enabled: true } }, '*');
    } catch (_) {}
  })

  // ---- AI 粒子造型指令下行（子 ← 父）----
  // 后端经事件 bus 推送 particle 指令时，扩展点：window.dispatchEvent(new CustomEvent('ella:particle',{detail:{preset:'heart'}}))
  window.addEventListener('ella:particle', (e) => {
    const preset = e?.detail?.preset || e?.detail?.name
    const text = e?.detail?.text, phrase = e?.detail?.phrase
    const color = e?.detail?.color, action = e?.detail?.action
    if (frame?.contentWindow) {
      try {
        // color 指令单独下发；否则沿用 shape/reset
        if (action === 'color') {
          frame.contentWindow.postMessage({ __jarvis: 1, action: 'color', value: color }, '*')
        } else {
          frame.contentWindow.postMessage({ __jarvis: 1, action: preset ? 'shape' : 'reset', value: preset, text, phrase }, '*')
        }
      } catch (_) {}
    }
  })

  // ---- 主题切换联动：覆盖 applyTheme 不易，改用监听 body data-theme 变化 ----
  const obs = new MutationObserver(() => {
    if (!frame?.contentWindow) return
    const light = document.body.dataset.theme === 'arctic' || document.body.dataset.theme === 'sand'
    try { frame.contentWindow.postMessage({ __jarvis: 1, action: 'theme', value: light ? 'light' : 'dark' }, '*') } catch (_) {}
  })
  obs.observe(document.body, { attributes: true, attributeFilter: ['data-theme'] })

  return { frame, card }
}
