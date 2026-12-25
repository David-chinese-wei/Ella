// 融合版：本地 TTS（Web Speech API，离线可用，多种音色）。
// 审理意见：语音输出可选本地或云端，本地音色要多种，不改用户已选云端音色。
// 本模块只负责"本地"分支；云端仍走Ella既有 /tts/stream（豆包/MiniMax/OpenAI/ElevenLabs/火山）。
// 优先挑选中文语音，其次任意语音；zh-CN 由用户偏好决定。

const VOICE_MODE_KEY = 'ella-voice-output-mode'
const LOCAL_VOICE_KEY = 'ella-local-voice-id'

export function getVoiceOutputMode() {
  try { return localStorage.getItem(VOICE_MODE_KEY) || 'auto' } catch (_) { return 'auto' }
}
export function setVoiceOutputMode(mode) {
  try { localStorage.setItem(VOICE_MODE_KEY, mode) } catch (_) {}
}

export function listLocalVoices() {
  if (typeof speechSynthesis === 'undefined') return []
  return (speechSynthesis.getVoices() || []).map((v, i) => ({
    id: v.voiceURI || `${v.name}-${i}`,
    name: v.name,
    lang: v.lang,
    local: !!v.localService,
  }))
}

export function getLocalVoicesAsync(timeout = 1500) {
  return new Promise((resolve) => {
    if (typeof speechSynthesis === 'undefined') return resolve([])
    const read = () => listLocalVoices()
    const voices = read()
    if (voices.length) return resolve(voices)
    let done = false
    const finish = () => { if (done) return; done = true; resolve(read()) }
    speechSynthesis.onvoiceschanged = finish
    setTimeout(finish, timeout)
  })
}

function pickVoice(voices, wantedId) {
  if (wantedId) {
    const hit = voices.find(v => v.id === wantedId)
    if (hit) return hit
  }
  // 优先本地中文语音
  const zh = voices.filter(v => /^zh/i.test(v.lang))
  const zhLocal = zh.find(v => v.local)
  if (zhLocal) return zhLocal
  if (zh.length) return zh[0]
  // 其次任意本地语音
  return voices.find(v => v.local) || voices[0] || null
}

// 选择要用的 SpeechSynthesisVoice（供 UI 展示）
export async function resolveLocalVoice() {
  const voices = await getLocalVoicesAsync()
  let wanted = null
  try { wanted = localStorage.getItem(LOCAL_VOICE_KEY) } catch (_) {}
  return pickVoice(voices, wanted)
}

export function setLocalVoice(id) {
  try { localStorage.setItem(LOCAL_VOICE_KEY, id) } catch (_) {}
}

// 本地合成并播放；返回 Promise，播放结束 resolve。
// rate/pitch/volume 提供基础可调（保留"本地音色多种"）。
export async function speakLocal(text, { rate = 1, pitch = 1, volume = 1, voiceId = null } = {}) {
  if (typeof speechSynthesis === 'undefined') throw new Error('当前浏览器不支持本地语音合成')
  const voices = await getLocalVoicesAsync()
  const voice = pickVoice(voices, voiceId)
  return new Promise((resolve, reject) => {
    try {
      speechSynthesis.cancel()
      const u = new SpeechSynthesisUtterance(String(text || ''))
      if (voice) {
        u.voice = voice
        u.lang = voice.lang
      }
      u.rate = Math.max(0.5, Math.min(2, Number(rate) || 1))
      u.pitch = Math.max(0, Math.min(2, Number(pitch) || 1))
      u.volume = Math.max(0, Math.min(1, Number(volume) || 1))
      u.onend = () => resolve({ ok: true, voice: voice?.name || 'default', local: true })
      u.onerror = (e) => reject(new Error(e?.error || '本地合成失败'))
      speechSynthesis.speak(u)
    } catch (err) { reject(err) }
  })
}

export function cancelLocal() {
  try { speechSynthesis?.cancel() } catch (_) {}
}
