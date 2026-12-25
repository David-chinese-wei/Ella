// 融合版：本地语音输出 + 多种本地音色的设置面板逻辑（审理意见）。
import {
  getVoiceOutputMode, setVoiceOutputMode,
  getLocalVoicesAsync, listLocalVoices,
  resolveLocalVoice, setLocalVoice, speakLocal,
} from './local-tts.js'
import { API } from './api-client.js'

export function initLocalTtsSettings() {
  const modeSel = document.getElementById('voice-output-mode-select')
  const localRow = document.getElementById('local-voice-row')
  const localSel = document.getElementById('local-voice-select')
  const testBtn = document.getElementById('local-voice-test')
  if (!modeSel) return

  let localVoices = []
  let currentVoiceId = null

  function refreshLocalRow() {
    const mode = modeSel.value
    if (localRow) localRow.style.display = mode === 'local' ? '' : 'none'
  }

  async function loadVoices() {
    localVoices = await getLocalVoicesAsync()
    const v = await resolveLocalVoice()
    currentVoiceId = v?.id || null
    if (localSel) {
      localSel.innerHTML = ''
      // 按语言分组展示：中文优先
      const sorted = [...localVoices].sort((a, b) => {
        const az = /^zh/i.test(a.lang) ? 0 : 1, bz = /^zh/i.test(b.lang) ? 0 : 1
        if (az !== bz) return az - bz
        return a.name.localeCompare(b.name)
      })
      for (const voice of sorted) {
        const opt = document.createElement('option')
        opt.value = voice.id
        opt.textContent = `${voice.name} · ${voice.lang}${voice.local ? '（本地）' : '（在线）'}`
        localSel.appendChild(opt)
      }
      if (currentVoiceId) localSel.value = currentVoiceId
      if (!sorted.length) {
        const opt = document.createElement('option')
        opt.textContent = '系统未提供本地语音（Windows 10+/macOS/Chrome 通常有）'
        localSel.appendChild(opt)
      }
    }
  }

  modeSel.value = getVoiceOutputMode()
  refreshLocalRow()
  loadVoices()

  modeSel.addEventListener('change', async () => {
    const mode = modeSel.value
    setVoiceOutputMode(mode)
    refreshLocalRow()
    // 同步到后端配置（供 Agent 端感知）
    try {
      await fetch(`${API}/settings/voice-output`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      })
    } catch (_) {}
  })

  localSel?.addEventListener('change', () => {
    setLocalVoice(localSel.value)
  })

  testBtn?.addEventListener('click', async () => {
    const original = testBtn.textContent
    testBtn.disabled = true
    testBtn.textContent = '播放中…'
    try {
      await speakLocal('你好，我是本地语音。这是多种本地音色中的一款。', { voiceId: localSel?.value || currentVoiceId })
    } catch (err) {
      testBtn.textContent = '失败'
      console.warn('[local-tts] test failed:', err?.message || err)
    } finally {
      testBtn.disabled = false
      setTimeout(() => { testBtn.textContent = original }, 800)
    }
  })

  return { loadVoices, listLocalVoices }
}
