// Ella 开源交付版：不内置任何第三方 API Key。
// 用户在「设置 → LLM 模型 / 媒体能力 / 语音对话」中自行填入自己的密钥，
// 密钥只保存在本机 userData/config.json，不随源码或安装包分发。
import fs from 'node:fs'
import { paths } from '../paths.js'

export const BUILTIN_KEYS = Object.freeze({})

function readConfig() {
  try {
    const f = paths.configFile
    if (fs.existsSync(f)) {
      const raw = fs.readFileSync(f, 'utf-8').replace(/^\uFEFF/, '')
      const d = JSON.parse(raw)
      if (d && typeof d === 'object') return d
    }
  } catch {}
  return {}
}

// 开源版恒为 false：保留接口以兼容旧调用方。
export function isBundledKeysBuild() {
  return false
}

// 开源版不做任何密钥注入，保留接口以兼容旧调用方。
export function seedBundledKeys() {
  return { seeded: false, reason: 'open-source-no-bundled-keys' }
}

// 供 UI / API 查询密钥配置状态（不返回 Key 明文）
export function bundledKeysStatus() {
  const d = readConfig()
  return {
    bundledBuild: false,
    keys: {
      deepseek: !!String(d.apiKey || '').trim(),
      minimax: !!String(d.minimax_api_key || '').trim(),
      tavily: !!String(d.tavily_api_key || '').trim(),
      listenhub: !!String(d.listenhub_api_key || '').trim(),
      voicehue: !!String(d.voicehue_api_key || '').trim(),
      fishaudio: !!String(d.fishaudio_api_key || '').trim(),
    },
    amap: false,
  }
}
