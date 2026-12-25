// 手机端贾维斯遗留的 3 个云端 TTS 平台迁移到桌面端：
//   - listenhub : POST https://api.marswave.ai/openapi/v1/tts
//   - voicehue  : POST https://voicehue.com/v1/audio/speech  (OpenAI speech 兼容)
//   - fishaudio : POST https://api.fish.audio/v1/tts          (模型在 header，音色在 reference_id)
// 三家都支持「自定义请求地址(endpoint)」和「自定义音色(voice)」；开源版不内置密钥，需用户自行填写。
// 统一返回 Node.js Readable stream，供 /tts/stream pipe 给前端。
import '../network-proxy.js'
import { Readable } from 'stream'

// 开源版不内置任何凭证；保留导出以兼容旧调用方。
export const EXTRA_BUILTIN_KEYS = Object.freeze({
  listenhub: '',
  voicehue: '',
  fishaudio: '',
})

// 默认请求地址（可在设置里改成任意兼容端点）。
export const EXTRA_DEFAULT_ENDPOINTS = {
  listenhub: 'https://api.marswave.ai/openapi/v1/tts',
  voicehue: 'https://voicehue.com/v1/audio/speech',
  fishaudio: 'https://api.fish.audio/v1/tts',
}

// 已选好的默认音色（"之前那几个已经选好音色了，就直接按默认的来"）。
export const EXTRA_DEFAULT_VOICES = {
  listenhub: 'minimax-official-chinese-mandarin-male-announcer-c81caef80f',
  voicehue: 'vh-baichuan',
  fishaudio: '229a0fb6723a49a1a81974e2ef60ab7c',
}

// 音色拉取接口地址（ListenHub / VoiceHue 有列表接口；Fish Audio 用 GET /v1/model 声音库）。
export const EXTRA_VOICE_LIST_ENDPOINTS = {
  listenhub: 'https://api.marswave.ai/openapi/v1/speakers/list',
  voicehue: 'https://voicehue.com/v1/voices',
  fishaudio: 'https://api.fish.audio/v1/model',
}

// 预置音色（设置页下拉框默认显示；与手机端 CloudTts.presets 一致）。
export const EXTRA_PRESET_VOICES = {
  listenhub: [
    { id: 'minimax-official-chinese-mandarin-male-announcer-c81caef80f', label: '播报男声（默认）' },
    { id: 'suzhe-45bbbe54', label: '苏哲·男' },
    { id: 'gaoqing3-bfb5c88a', label: '高晴·女' },
    { id: 'CN-Man-Beijing-V2', label: '原野·男(北京)' },
  ],
  voicehue: [
    { id: 'vh-baichuan', label: '柏川·男·播报(默认)' },
    { id: 'vh-yangye', label: '阳野·男·活力' },
    { id: 'vh-qinghe', label: '清禾·女·平静' },
    { id: 'vh-zhixia', label: '映夏·女·活力' },
    { id: 'vh-warm-design', label: '暖声·女·平静' },
  ],
  fishaudio: [
    { id: '229a0fb6723a49a1a81974e2ef60ab7c', label: 'Narrator·旁白(权威·默认)' },
    { id: '6b423d0583a44decb3deb9342647316c', label: 'Narrator·旁白(戏剧)' },
    { id: '6ad47dd81f6a42ffa5c8024f55d63787', label: 'Narrator·电台(温暖)' },
    { id: '', label: '内置默认音色（不传 reference_id）' },
  ],
}

function pickEndpoint(custom, fallback) {
  const v = String(custom || '').trim()
  return v || fallback
}

function bufStream(buf) {
  return Readable.from([buf])
}

// ── ListenHub（Marswave）────────────────────────────────────────────────────
async function streamListenHub({ text, voiceId, apiKey, endpoint }) {
  const key = apiKey || EXTRA_BUILTIN_KEYS.listenhub
  if (!key) throw new Error('ListenHub TTS: 缺少 API Key')
  const url = pickEndpoint(endpoint, EXTRA_DEFAULT_ENDPOINTS.listenhub)
  const resp = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      input: text,
      voice: voiceId || EXTRA_DEFAULT_VOICES.listenhub,
      response_format: 'mp3',
      speed: 1.0,
    }),
  })
  if (!resp.ok) throw new Error(`ListenHub TTS 失败 (${resp.status}): ${(await resp.text()).slice(0, 300)}`)
  return Readable.fromWeb(resp.body)
}

// ── VoiceHue（OpenAI speech 兼容）────────────────────────────────────────────
async function streamVoiceHue({ text, voiceId, apiKey, endpoint }) {
  const key = apiKey || EXTRA_BUILTIN_KEYS.voicehue
  if (!key) throw new Error('VoiceHue TTS: 缺少 API Key')
  const url = pickEndpoint(endpoint, EXTRA_DEFAULT_ENDPOINTS.voicehue)
  const resp = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'voicehue-tts',
      input: text,
      voice: voiceId || EXTRA_DEFAULT_VOICES.voicehue,
      response_format: 'mp3',
      speed: 1.0,
    }),
  })
  if (!resp.ok) throw new Error(`VoiceHue TTS 失败 (${resp.status}): ${(await resp.text()).slice(0, 300)}`)
  return Readable.fromWeb(resp.body)
}

// ── Fish Audio（模型在 header，音色在 reference_id）──────────────────────────
async function streamFishAudio({ text, voiceId, apiKey, endpoint, model }) {
  const key = apiKey || EXTRA_BUILTIN_KEYS.fishaudio
  if (!key) throw new Error('Fish Audio TTS: 缺少 API Key')
  const url = pickEndpoint(endpoint, EXTRA_DEFAULT_ENDPOINTS.fishaudio)
  const body = { text, format: 'mp3', mp3_bitrate: 128 }
  const ref = voiceId || EXTRA_DEFAULT_VOICES.fishaudio
  if (ref) body.reference_id = ref
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      model: model || 's2.1-pro-free',
    },
    body: JSON.stringify(body),
  })
  if (!resp.ok) throw new Error(`Fish Audio TTS 失败 (${resp.status}): ${(await resp.text()).slice(0, 300)}`)
  const ct = resp.headers.get('content-type') || ''
  if (ct.includes('audio/')) return Readable.fromWeb(resp.body)
  const data = await resp.json()
  const b64 = data?.audio || data?.data
  if (!b64) throw new Error('Fish Audio TTS: 响应中无音频数据')
  return bufStream(Buffer.from(b64, 'base64'))
}

// 统一入口（由 tts-providers.js 的 streamTTS 分发调用）
export async function streamExtraTTS({ text, provider, voiceId, keys = {} }) {
  switch (provider) {
    case 'listenhub':
      return streamListenHub({ text, voiceId, apiKey: keys.listenhubKey, endpoint: keys.listenhubEndpoint })
    case 'voicehue':
      return streamVoiceHue({ text, voiceId, apiKey: keys.voicehueKey, endpoint: keys.voicehueEndpoint })
    case 'fishaudio':
      return streamFishAudio({ text, voiceId, apiKey: keys.fishaudioKey, endpoint: keys.fishaudioEndpoint, model: keys.fishaudioModel })
    default:
      throw new Error(`未知扩展 TTS 服务商: ${provider}`)
  }
}

// ── 音色列表拉取 ─────────────────────────────────────────────────────────────
// 返回 [{ id, label, gender?, language?, demo? }]，供设置页人工选择。
export async function fetchExtraVoices({ provider, apiKey, endpoint, language = 'zh' }) {
  if (provider === 'listenhub') {
    const key = apiKey || EXTRA_BUILTIN_KEYS.listenhub
    const base = pickEndpoint(endpoint, EXTRA_VOICE_LIST_ENDPOINTS.listenhub).replace(/\/$/, '')
    const out = []
    for (const lang of ['zh', 'en']) {
      try {
        const resp = await fetch(`${base}?language=${lang}`, {
          headers: { Authorization: `Bearer ${key}` },
        })
        if (!resp.ok) continue
        const root = await resp.json()
        const items = root?.data?.items || []
        for (const it of items) {
          const p = it.profile || {}
          const desc = p.descriptionLocalized?.[language] || p.description || ''
          out.push({
            id: it.speakerId,
            label: [it.name, desc].filter(Boolean).join(' · '),
            gender: it.gender || '',
            language: lang,
            demo: it.demoAudioUrl || '',
          })
        }
      } catch (_) {}
    }
    return out
  }
  if (provider === 'voicehue') {
    const base = pickEndpoint(endpoint, EXTRA_VOICE_LIST_ENDPOINTS.voicehue).replace(/\/$/, '')
    try {
      const resp = await fetch(`${base}?language=${language}`)
      if (!resp.ok) return []
      const data = await resp.json()
      const arr = Array.isArray(data) ? data : (data?.data || data?.voices || [])
      return arr.map(v => ({
        id: v.id || v.voice || v.voice_id,
        label: v.name || v.label || v.id || v.voice,
        gender: v.gender || '',
        language: v.language || language,
        demo: v.preview_url || v.audio_url || v.demo || '',
      })).filter(x => x.id)
    } catch (_) { return [] }
  }
  if (provider === 'fishaudio') {
    const key = apiKey || EXTRA_BUILTIN_KEYS.fishaudio
    const base = pickEndpoint(endpoint, EXTRA_VOICE_LIST_ENDPOINTS.fishaudio).replace(/\/$/, '')
    try {
      const resp = await fetch(`${base}?page_size=50`, { headers: { Authorization: `Bearer ${key}` } })
      if (!resp.ok) return []
      const data = await resp.json()
      const arr = Array.isArray(data) ? data : (data?.items || data?.data || [])
      return arr.map(v => ({
        id: v.id || v._id || v.reference_id,
        label: v.title || v.name || v.id || v._id,
        gender: v.gender || '',
        language: v.language || '',
        demo: v.audio?.url || v.url || '',
      })).filter(x => x.id)
    } catch (_) { return [] }
  }
  return []
}
