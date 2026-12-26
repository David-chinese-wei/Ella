import path from 'node:path'
import { emitEvent, setStickyEvent } from '../../events.js'
import { externalBrowserSettings, externalBrowserStatus, findExternalBrowserBinary } from '../../mcp/external-browser.js'
import { saveBrowserSkillSettings } from '../../mcp/browser-backend.js'
import { pushMessage } from '../../inbound-message.js'
import { restartConnector } from '../../social/index.js'
import { replaceProvider } from '../../providers/registry.js'
import { MinimaxProvider } from '../../providers/minimax.js'
import {
  config,
  getActivationStatus,
  getEmbeddingConfig,
  getContextWindowConfig,
  getHeartbeatConfig,
  getMinimaxKey,
  getNetworkConfig,
  getProviderSummaries,
  getProviderModels,
  getSecurity,
  getSocialConfig,
  getTTSConfig,
  getVoiceConfig,
  saveLLMSettings,
  setEmbeddingConfig,
  setContextWindowConfig,
  setHeartbeatConfig,
  setMinimaxKey,
  setSecurity,
  setSocialConfig,
  setTemperature,
  setThinking,
  setThinkingLevel,
  setTTSConfig,
  setVoiceConfig,
  switchModel,
} from '../../config.js'
import { refreshScheduler } from '../../control.js'
import { EMBEDDING_PROVIDER_PRESETS } from '../../config.js'
import { TTS_PROVIDERS, TTS_VOICES, EXTRA_TTS_INFO } from '../../voice/tts-providers.js'
import { fetchExtraVoices, EXTRA_VOICE_LIST_ENDPOINTS } from '../../voice/extra-tts-providers.js'
import { getAgentName, validateAgentName } from '../agent.js'
import { jsonResponse, readJsonBody } from '../utils.js'
import { getConfig, setConfig } from '../../db.js'
import { getPersona, normalizePersonaId, personaConfig, PERSONAS } from '../../fusion/personas.js'
import { bundledKeysStatus } from '../../fusion/keys.js'
import { isLocalModelsEnabled, isOllamaInstalled, LOCAL_MODELS_CONFIG_KEY } from '../../agents/detector.js'
import { collectAgents } from '../../agents/registry.js'
import { isOpenSkydiveEnabled, USE_OPENSKYDRIVE_CONFIG_KEY } from './computer-control.js'
import { getMapServiceSettings, setMapServiceSettings } from '../../map-service.js'
import QRCode from 'qrcode'
import { getMcpServersConfig, setMcpServersConfig } from '../../mcp/config.js'
import { getMcpStatus, reconcileMcpClients } from '../../mcp/client-manager.js'
import {
  getLoginStatus as mijiaStatus, beginLogin as mijiaBeginLogin,
  waitForScan as mijiaWaitForScan, listDevices as mijiaListDevices,
  getProp as mijiaGetProp, setProp as mijiaSetProp, clearAuth as mijiaClearAuth,
} from '../../mijia.js'

function checkLocalOrToken(req, res, url, requireLocalOrToken) {
  if (typeof requireLocalOrToken === 'function') return requireLocalOrToken(req, res, url)
  jsonResponse(res, 403, { ok: false, error: 'forbidden' })
  return false
}

async function getNetworkSettingsForUi() {
  const network = getNetworkConfig()
  const accessEntries = await Promise.all((network.accessEntries || []).map(async entry => ({
    ...entry,
    qrDataUrl: await QRCode.toDataURL(entry.url, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 320,
      color: { dark: '#07110d', light: '#ffffff' },
    }),
    certificateQrDataUrl: await QRCode.toDataURL(entry.certificateUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
      color: { dark: '#07110d', light: '#ffffff' },
    }),
  })))
  return {
    ...network,
    accessEntries,
    preferredAccessUrl: accessEntries[0]?.url || '',
  }
}

export async function handleSettingsRoutes(req, res, url, { requireLocalOrToken, hasAllowedAccess } = {}) {
  if (req.method === 'GET' && url.pathname === '/settings') {
    const status = getActivationStatus()
    const minimaxKey = getMinimaxKey()
    jsonResponse(res, 200, {
      agent_name: getAgentName(),
      // 融合版：当前人格 + 可切换列表（决策2：默认 ELLA，双人格可切换）
      persona: (() => {
        const active = normalizePersonaId(getConfig('active_persona') || (getAgentName() === 'Ella' ? 'ella' : 'jarvis'))
        return {
          active,
          options: Object.values(PERSONAS).map(p => ({ id: p.id, label: p.label, name: p.name })),
        }
      })(),
      // 融合版：内置 Key 形态状态（决策7-B，不返回 Key 明文）
      bundledKeys: bundledKeysStatus(),
      // 融合版：浏览器控制可切换（决策4修正）+ 语音输出本地/云端可选（审理意见）
      browser: {
        mode: getConfig('browser_mode') || 'auto',
        options: [
          { id: 'auto', label: '自动（推荐 · Ella BrowserSkill）' },
          { id: 'system', label: '系统默认浏览器' },
          { id: 'embedded', label: '内置浏览器（Playwright）' },
        ],
      },
      voiceOutput: {
        mode: getConfig('voice_output_mode') || 'auto',
        options: [
          { id: 'auto', label: '自动（云端优先，失败回本地）' },
          { id: 'cloud', label: '云端音色（多供应商多种）' },
          { id: 'local', label: '本地合成（离线可用）' },
        ],
      },
      llm: {
        activated: status.activated,
        apiFormat: status.apiFormat,
        reasoningControl: status.reasoningControl,
        provider: status.provider,
        model: status.model,
        baseURL: status.baseURL,
        models: status.models,
        temperature: config.temperature,
        thinking: config.thinking === true,
        thinkingLevel: config.thinkingLevel || 'medium',
        contextWindow: getContextWindowConfig(),
        apiKey: config.apiKey || '',
      },
      providers: getProviderSummaries(),
      minimax: {
        configured: !!(globalThis.process?.env?.MINIMAX_API_KEY || minimaxKey),
      },
      heartbeat: getHeartbeatConfig(),
      network: getNetworkConfig(),
      // 本地模型（Ollama）：默认关闭，开启后才会在下次扫描/保存时探测本机 Ollama
      localModels: {
        enabled: isLocalModelsEnabled(),
        ollamaInstalled: isOllamaInstalled(),
      },
      // 电脑控制：是否启用可选的 OpenSkydive 原生执行器（默认关闭，需另行安装 OpenSkydive）
      computerControl: {
        useOpenSkydive: isOpenSkydiveEnabled(),
      },
    })
    return true
  }

  // 电脑控制：OpenSkydive 原生执行器开关（默认关闭；开启会明显加快额度/Token 消耗）
  if (req.method === 'POST' && url.pathname === '/settings/computer-control') {
    try {
      const body = await readJsonBody(req)
      const useOpenSkydive = body?.useOpenSkydive === true
      setConfig(USE_OPENSKYDRIVE_CONFIG_KEY, useOpenSkydive ? 'true' : 'false')
      let service = null
      if (useOpenSkydive) {
        try {
          const { ensureOpenSkydiveService } = await import('../../mcp/openskydive-bundle.js')
          service = await ensureOpenSkydiveService({ timeoutMs: 22000 })
        } catch (e) {
          service = { ok: false, error: e?.message || String(e) }
        }
      }
      // 让内置 MCP server 列表立即按新开关重建连接（开启时连上 OpenSkydive，关闭时断开并移除）
      try {
        const { reconcileMcpClients } = await import('../../mcp/client-manager.js')
        await reconcileMcpClients()
      } catch {}
      jsonResponse(res, 200, {
        ok: true,
        computerControl: { useOpenSkydive },
        serviceReady: service ? service.ok === true : false,
        ...(service && !service.ok && service.error ? { serviceError: service.error } : {}),
      })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  // 本地模型（Ollama）开关：关闭时启动阶段不会探测 Ollama，避免被动拉起占内存
  if (req.method === 'POST' && url.pathname === '/settings/local-models') {
    try {
      const body = await readJsonBody(req)
      const enabled = body?.enabled === true
      setConfig(LOCAL_MODELS_CONFIG_KEY, enabled ? 'true' : 'false')
      if (enabled) {
        // 用户显式开启：才允许本次扫描执行 `ollama list`（可能拉起 Ollama）
        try { await collectAgents() } catch {}
      }
      jsonResponse(res, 200, {
        ok: true,
        localModels: { enabled, ollamaInstalled: isOllamaInstalled() },
      })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/agent-name') {
    try {
      const { agentName, agent_name } = await readJsonBody(req)
      const trimmedName = validateAgentName(agentName ?? agent_name)
      if (trimmedName) setConfig('agent_name', trimmedName)
      const name = getAgentName()
      setStickyEvent('agent_name_updated', { name })
      emitEvent('agent_name_updated', { name })
      jsonResponse(res, 200, { ok: true, agent_name: name })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  // 融合版：双人格切换（决策2-B 默认 ELLA，可切贾维斯）。写入 agent_name/persona/active_persona 三键。
  if (req.method === 'POST' && url.pathname === '/settings/persona') {
    try {
      const body = await readJsonBody(req)
      const id = normalizePersonaId(body?.persona ?? body?.id ?? body?.active)
      const cfg = personaConfig(id)
      for (const [key, value] of Object.entries(cfg)) setConfig(key, value)
      const p = getPersona(id)
      setStickyEvent('agent_name_updated', { name: p.agentName })
      emitEvent('agent_name_updated', { name: p.agentName })
      jsonResponse(res, 200, {
        ok: true,
        persona: { active: p.id, name: p.name, label: p.label },
        agent_name: p.agentName,
      })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  // 融合版：浏览器控制模式切换（决策4：内置 ↔ system-browser 可自行切换）
  if (req.method === 'POST' && (url.pathname === '/settings/browser-mode' || url.pathname === '/settings/browser')) {
    try {
      const body = await readJsonBody(req)
      const mode = ['auto', 'system', 'embedded'].includes(body?.mode) ? body.mode : 'auto'
      setConfig('browser_mode', mode)
      jsonResponse(res, 200, { ok: true, browser_mode: mode })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  // 融合版：语音输出模式切换（审理意见：本地 / 云端可选）
  if (req.method === 'POST' && (url.pathname === '/settings/voice-output' || url.pathname === '/settings/voice-output-mode')) {
    try {
      const body = await readJsonBody(req)
      const mode = ['auto', 'cloud', 'local'].includes(body?.mode) ? body.mode : 'auto'
      setConfig('voice_output_mode', mode)
      jsonResponse(res, 200, { ok: true, voice_output_mode: mode })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/model') {
    try {
      const { provider, apiKey, model, baseURL, apiFormat, reasoningControl } = await readJsonBody(req)
      const result = provider || apiKey || baseURL || apiFormat !== undefined || reasoningControl !== undefined
        ? await saveLLMSettings({ provider, apiKey, model, baseURL, apiFormat, reasoningControl })
        : switchModel(model)
      emitEvent('model_switched', result)
      jsonResponse(res, 200, { ok: true, ...result })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/models') {
    try {
      const { provider, apiKey, baseURL, forceRefresh } = await readJsonBody(req)
      const catalog = await getProviderModels({ provider, apiKey, baseURL, forceRefresh: forceRefresh === true })
      jsonResponse(res, 200, { ok: true, provider, ...catalog })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/temperature') {
    try {
      const { temperature } = await readJsonBody(req)
      const result = setTemperature(temperature)
      jsonResponse(res, 200, { ok: true, ...result })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/thinking') {
    try {
      const body = await readJsonBody(req)
      const result = body.thinkingLevel !== undefined
        ? setThinkingLevel(body.thinkingLevel)
        : setThinking(body.thinking)
      jsonResponse(res, 200, { ok: true, ...result })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/context-window') {
    try {
      const updates = await readJsonBody(req)
      const contextWindow = setContextWindowConfig(updates)
      jsonResponse(res, 200, { ok: true, contextWindow })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'GET' && url.pathname === '/settings/heartbeat') {
    jsonResponse(res, 200, { ok: true, heartbeat: getHeartbeatConfig() })
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/heartbeat') {
    try {
      const body = await readJsonBody(req)
      const heartbeat = setHeartbeatConfig(body)
      refreshScheduler()
      emitEvent('heartbeat_settings_updated', heartbeat)
      jsonResponse(res, 200, { ok: true, heartbeat })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'GET' && url.pathname === '/settings/mcp') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    jsonResponse(res, 200, {
      ok: true,
      mcp: getMcpServersConfig(),
      status: getMcpStatus(),
    })
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/mcp') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    try {
      const body = await readJsonBody(req)
      const mcp = setMcpServersConfig(body)
      const status = await reconcileMcpClients()
      emitEvent('mcp_settings_updated', {
        serverCount: mcp.servers.length,
        enabledCount: mcp.servers.filter(server => server.enabled).length,
        toolCount: status.toolCount,
      })
      jsonResponse(res, 200, { ok: true, mcp, status })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  // ── 米家智能家居 ──
  if (url.pathname === '/settings/mijia/status' && req.method === 'GET') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    jsonResponse(res, 200, { ok: true, ...mijiaStatus() })
    return true
  }
  // 开始登录：返回二维码内容（loginUrl）+ 远程直链（qrUrl）
  if (url.pathname === '/settings/mijia/login' && req.method === 'POST') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    try {
      const body = await readJsonBody(req)
      const result = await mijiaBeginLogin({ forceNew: body?.forceNew === true })
      let qrDataUrl = ''
      if (!result.alreadyLoggedIn && result.loginUrl) {
        try { qrDataUrl = await QRCode.toDataURL(result.loginUrl, { width: 480, margin: 1, errorCorrectionLevel: 'M' }) } catch {}
      }
      jsonResponse(res, 200, { ok: true, ...result, qrDataUrl })
    } catch (err) {
      jsonResponse(res, 400, { ok: false, error: err?.message || '发起登录失败' })
    }
    return true
  }
  // 等待扫码：一次长轮询（前端每 3~5 秒调用）
  if (url.pathname === '/settings/mijia/poll' && req.method === 'POST') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    try {
      const result = await mijiaWaitForScan({ timeoutMs: 90000 })
      jsonResponse(res, 200, { ok: true, ...result })
    } catch (err) {
      jsonResponse(res, 400, { ok: false, error: err?.message || '轮询失败' })
    }
    return true
  }
  // 设备列表
  if (url.pathname === '/settings/mijia/devices' && req.method === 'GET') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    try {
      const devices = await mijiaListDevices()
      jsonResponse(res, 200, { ok: true, devices })
    } catch (err) {
      jsonResponse(res, 400, { ok: false, error: err?.message || '获取设备失败' })
    }
    return true
  }
  // 读取/设置设备属性
  if (url.pathname === '/settings/mijia/prop' && req.method === 'POST') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    try {
      const body = await readJsonBody(req)
      if (body?.action === 'set') {
        const r = await mijiaSetProp(body)
        jsonResponse(res, 200, { ok: true, result: r })
      } else {
        const r = await mijiaGetProp(body)
        jsonResponse(res, 200, { ok: true, result: r })
      }
    } catch (err) {
      jsonResponse(res, 400, { ok: false, error: err?.message || '属性操作失败' })
    }
    return true
  }
  // 退出登录
  if (url.pathname === '/settings/mijia/logout' && req.method === 'POST') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    mijiaClearAuth()
    jsonResponse(res, 200, { ok: true })
    return true
  }

  if (req.method === 'GET' && url.pathname === '/settings/security') {
    if (!hasAllowedAccess?.(req, url)) {
      jsonResponse(res, 403, { ok: false, error: 'forbidden' })
      return true
    }
    jsonResponse(res, 200, { ok: true, security: getSecurity(), network: await getNetworkSettingsForUi() })
    return true
  }

  if (req.method === 'GET' && url.pathname === '/settings/map') {
    jsonResponse(res, 200, { ok: true, map: getMapServiceSettings() })
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/map') {
    try {
      const body = await readJsonBody(req)
      const map = setMapServiceSettings(body)
      jsonResponse(res, 200, { ok: true, map })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/security') {
    if (!checkLocalOrToken(req, res, url, requireLocalOrToken)) return true
    try {
      const updates = await readJsonBody(req)
      const previousNetwork = getNetworkConfig()
      const result = setSecurity(updates)
      const network = getNetworkConfig()
      jsonResponse(res, 200, {
        ok: true,
        security: result,
        network: {
          ...(network.allowLanAccess ? await getNetworkSettingsForUi() : network),
          restartRequired: previousNetwork.allowLanAccess !== network.allowLanAccess,
        },
      })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'GET' && url.pathname === '/settings/social') {
    jsonResponse(res, 200, { ok: true, social: getSocialConfig() })
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/social') {
    try {
      const updates = await readJsonBody(req)
      const PLATFORM_KEYS = {
        discord: ['DISCORD_BOT_TOKEN'],
        feishu: ['FEISHU_APP_ID', 'FEISHU_APP_SECRET'],
      }
      const previousValues = Object.fromEntries(
        Object.values(PLATFORM_KEYS).flat().map(key => [key, process.env[key] || ''])
      )
      setSocialConfig(updates)
      // Compare effective credentials only after a successful save. Clearing a
      // credential must also restart the connector so the old session is stopped.
      const restarts = new Set(Object.entries(PLATFORM_KEYS)
        .filter(([, keys]) => keys.some(key => previousValues[key] !== (process.env[key] || '')))
        .map(([platform]) => platform))
      if (updates._clawbot_connect) restarts.add('wechat-clawbot')
      if (updates._feishu_disconnect) restarts.add('feishu')
      for (const platform of restarts) {
        restartConnector(platform, { pushMessage, emitEvent }).catch(err =>
          console.warn(`[social] restart ${platform} failed:`, err.message)
        )
      }
      jsonResponse(res, 200, { ok: true, social: getSocialConfig() })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/minimax') {
    try {
      const { apiKey } = await readJsonBody(req)
      const trimmed = String(apiKey || '').trim()
      if (!trimmed) throw new Error('API key cannot be empty')
      setMinimaxKey(trimmed)
      replaceProvider(new MinimaxProvider({ apiKey: trimmed }))
      jsonResponse(res, 200, { ok: true, configured: true })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'GET' && url.pathname === '/settings/voice') {
    jsonResponse(res, 200, { ok: true, voice: getVoiceConfig() })
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/voice') {
    try {
      const body = await readJsonBody(req)
      setVoiceConfig(body)
      jsonResponse(res, 200, { ok: true, voice: getVoiceConfig() })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'GET' && url.pathname === '/settings/tts') {
    jsonResponse(res, 200, {
      ok: true,
      tts: getTTSConfig(),
      providers: TTS_PROVIDERS,
      voices: TTS_VOICES,
      extra: EXTRA_TTS_INFO,
      voiceListEndpoints: EXTRA_VOICE_LIST_ENDPOINTS,
    })
    return true
  }

  // 【拉取音色列表】手机端遗留三家的在线音色：ListenHub / VoiceHue / Fish Audio。
  // 密钥与请求地址均可由前端传入（支持自定义端点）；不传则用内置密钥/默认地址。
  if (req.method === 'POST' && url.pathname === '/settings/tts/voices') {
    try {
      const body = await readJsonBody(req)
      const provider = String(body?.provider || '').trim()
      if (!['listenhub', 'voicehue', 'fishaudio'].includes(provider)) {
        return jsonResponse(res, 400, { ok: false, error: 'provider 必须是 listenhub / voicehue / fishaudio' })
      }
      const creds = getTTSCredentials()
      const keyMap = { listenhub: 'listenhubKey', voicehue: 'voicehueKey', fishaudio: 'fishaudioKey' }
      const epMap = { listenhub: 'listenhubEndpoint', voicehue: 'voicehueEndpoint', fishaudio: 'fishaudioEndpoint' }
      const apiKey = String(body?.apiKey || creds[keyMap[provider]] || '')
      const endpoint = String(body?.endpoint || creds[epMap[provider]] || '')
      const voices = await fetchExtraVoices({ provider, apiKey, endpoint, language: body?.language || 'zh' })
      jsonResponse(res, 200, { ok: true, provider, count: voices.length, voices })
    } catch (err) {
      jsonResponse(res, 400, { ok: false, error: err?.message || String(err) })
    }
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/tts') {
    try {
      const body = await readJsonBody(req)
      setTTSConfig(body)
      jsonResponse(res, 200, { ok: true, tts: getTTSConfig() })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  if (req.method === 'GET' && url.pathname === '/settings/embedding') {
    jsonResponse(res, 200, {
      ok: true,
      embedding: getEmbeddingConfig(),
      presets: EMBEDDING_PROVIDER_PRESETS,
    })
    return true
  }

  if (req.method === 'POST' && url.pathname === '/settings/embedding') {
    try {
      const body = await readJsonBody(req)
      setEmbeddingConfig(body)
      try {
        const { clearEmbeddingCache } = await import('../../embedding.js')
        clearEmbeddingCache()
      } catch {}
      try {
        const { getEmbeddingCredentials } = await import('../../config.js')
        const cred = getEmbeddingCredentials()
        if (cred?.provider === 'local' && cred.model) {
          const { warmupLocalEmbedding } = await import('../../embedding-local.js')
          warmupLocalEmbedding(cred.model).catch(() => {})
        }
      } catch {}
      jsonResponse(res, 200, { ok: true, embedding: getEmbeddingConfig() })
    } catch (err) {
      jsonResponse(res, err.statusCode === 413 ? 413 : 400, { ok: false, error: err.message })
    }
    return true
  }

  // ── 外部浏览器控制（Google Chrome / Microsoft Edge via CDP）──
  if (url.pathname === '/settings/browser-backend') {
    if (req.method === 'GET') {
      const settings = externalBrowserSettings()
      const chrome = await externalBrowserStatus('chrome')
      const edge = await externalBrowserStatus('edge')
      jsonResponse(res, 200, {
        ok: true,
        backend: settings.backend,
        options: ['embedded', 'chrome', 'edge', 'browserskill'],
        settings,
        chrome,
        edge,
        detected: {
          chrome: findExternalBrowserBinary('chrome'),
          edge: findExternalBrowserBinary('edge'),
        },
      })
      return true
    }
    if (req.method === 'POST') {
      try {
        const body = await readJsonBody(req)
        const patch = {}
        if (['embedded', 'chrome', 'edge', 'browserskill'].includes(String(body?.backend || ''))) {
          patch.backend = String(body.backend)
        }
        for (const key of ['chromePath', 'edgePath']) {
          if (typeof body?.[key] === 'string') {
            const v = body[key].trim()
            if (v && !path.isAbsolute(v)) throw new Error(`${key} 必须是绝对路径`)
            patch[key] = v
          }
        }
        for (const key of ['chromePort', 'edgePort']) {
          if (body?.[key] != null) {
            const n = Number(body[key])
            if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error(`${key} 端口无效`)
            patch[key] = n
          }
        }
        const saved = saveBrowserSkillSettings(patch)
        try {
          const { reconcileMcpClients } = await import('../../mcp/client-manager.js')
          reconcileMcpClients().catch(() => {})
        } catch {}
        jsonResponse(res, 200, { ok: true, backend: saved.backend, settings: externalBrowserSettings() })
      } catch (err) {
        jsonResponse(res, 400, { ok: false, error: err.message })
      }
      return true
    }
  }

  return false
}
