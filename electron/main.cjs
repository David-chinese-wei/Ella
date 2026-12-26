const PLATFORM = process.platform
const IS_WIN = PLATFORM === 'win32'
const IS_MAC = PLATFORM === 'darwin'
const IS_LINUX = PLATFORM === 'linux'

// Windows: 把控制台代码页切到 UTF-8，避免中文 stdout 显示为乱码。
// 用 stdio:'ignore'+windowsHide：绝不能用 stdio:'inherit' —— 在 Electron 主进程启动最早期
// 让 chcp 子进程继承 stdout 句柄，会搅乱本进程的 stdout，导致后续 console.log 写到一定量后
// 阻塞、整个后端 bootstrap 卡死（实测）。npm 的 start/dev/start:backend 通过
// scripts/start.mjs 在 Windows 启动前设置 UTF-8 代码页；
// 这里只作无副作用的兜底。
if (IS_WIN) {
  try {
    require('child_process').execSync('chcp 65001', { stdio: 'ignore', windowsHide: true })
  } catch (_) {}
}

const { app, BaseWindow, BrowserWindow, WebContentsView, View, webContents, session, shell, dialog, Menu, ipcMain, Tray, nativeImage, clipboard, systemPreferences, globalShortcut } = require('electron')
// Ella 内置浏览器：开启仅本机回环的 CDP 端口，供内置 chrome-devtools-mcp 工具链连接 WebContentsView
app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
app.commandLine.appendSwitch('remote-debugging-port', '0')
const path = require('path')
const fs = require('fs')
const net = require('net')
const http = require('http')
const https = require('https')
const { EventEmitter } = require('events')
const { pathToFileURL } = require('url')
const githubUpdater = require('./github-updater.cjs')
const wakeWord = require('./wake-word.cjs')
const devLight = require('./dev-board-light.cjs')
const { createSafeStorageNotice } = require('./safe-storage-notice.cjs')
const { configureBundledNodeRuntime } = require('./playwright-runtime.cjs')
// 融合版：内置 Key 种子（必须在后端 config.js 模块初始化之前执行）
const { seedBundledKeys: seedBundledKeysPreload } = require('./fusion-keys.cjs')
const { createTrustedWindowSenderGuard } = require('./trusted-window-senders.cjs')
// Ella 内置浏览器（WebContentsView 宿主）
const { BROWSER_EMBED_PARTITION, createBrowserEmbedHost } = require('./browser-embed-host.cjs')
const { createBrowserDataStore } = require('./browser-data.cjs')

// The ESM backend is imported into this Electron main process. Expose the
// main-process-only permission API without requiring ESM modules to import the
// special Electron built-in module themselves.
globalThis.ellaSystemPreferences = systemPreferences

const IS_DEV = !app.isPackaged
const WINDOWS_APP_USER_MODEL_ID = 'com.dianxing.ella'
// 与 Windows 原生标题栏高度对齐（约 30px），避免 38px 显得厚重；
// CSS 侧用 env(titlebar-area-height, 30px) 同步，两处必须一致。
const WINDOWS_TITLE_BAR_HEIGHT = 30
const WINDOWS_TITLE_BAR_THEMES = Object.freeze({
  startup: { color: '#0b0d10', symbolColor: '#e7edf3' },
  midnight: { color: '#111821', symbolColor: '#f3f5fb' },
  phosphor: { color: '#050806', symbolColor: '#c8f0c8' },
  violet: { color: '#0d0a1a', symbolColor: '#e4deff' },
  rose: { color: '#1a0f16', symbolColor: '#f4e0e4' },
  arctic: { color: '#f5f7f9', symbolColor: '#1a2330' },
  sand: { color: '#f2ede3', symbolColor: '#2a231a' },
})

function windowsTitleBarOverlay(theme = 'startup') {
  const colors = WINDOWS_TITLE_BAR_THEMES[theme] || WINDOWS_TITLE_BAR_THEMES.midnight
  return { ...colors, height: WINDOWS_TITLE_BAR_HEIGHT }
}

function resolvePortableRoot() {
  if (IS_DEV) return null
  const requestedRoot = process.env.ELLA_PORTABLE_DIR?.trim()
  if (requestedRoot) return path.resolve(requestedRoot)
  const exeDir = path.dirname(process.execPath)
  return fs.existsSync(path.join(exeDir, 'portable.flag')) ? exeDir : null
}

const PORTABLE_ROOT = resolvePortableRoot()
const PORTABLE_USER_DIR = PORTABLE_ROOT ? path.join(PORTABLE_ROOT, 'data') : null
const IS_PORTABLE = Boolean(PORTABLE_USER_DIR)
if (PORTABLE_USER_DIR) {
  try { fs.mkdirSync(PORTABLE_USER_DIR, { recursive: true }) } catch {}
  app.setPath('userData', PORTABLE_USER_DIR)
  process.env.ELLA_USER_DIR ||= PORTABLE_USER_DIR
}

// ── 品牌改名迁移：Bailongma → Ella ──────────────────────────────────────────
// 旧版 appId=com.xiaoyuanda.bailongma、productName=Bailongma，userData 落在
// %APPDATA%\Bailongma；改名后 userData 变成 %APPDATA%\Ella，导致"更新"后
// 对话、记忆、配置（含 API Key）、工作空间全部"消失"（其实还在旧目录）。
// 这里在启动时做一次性的目录级复制（不删除旧目录，可回退），只在新目录
// 尚无实质数据时执行，并用 marker 保证幂等。
function migrateLegacyUserData() {
  if (IS_DEV || IS_PORTABLE || process.platform !== 'win32') return
  try {
    const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming')
    const legacyDir = path.join(appData, 'Bailongma')
    const marker = path.join(USER_DIR, '.ella-migrated-from-bailongma')
    if (path.resolve(legacyDir) === path.resolve(USER_DIR)) return
    if (!fs.existsSync(legacyDir)) return
    if (fs.existsSync(marker)) return

    // 判断新目录是否已有实质数据：有 config.json 或 data/jarvis.db 即视为已初始化。
    const hasNewData = fs.existsSync(path.join(USER_DIR, 'config.json')) ||
      fs.existsSync(path.join(USER_DIR, 'data', 'jarvis.db'))
    if (hasNewData) {
      // 已有新数据则不覆盖，仅打 marker 避免每次启动都检查。
      try { fs.writeFileSync(marker, 'skipped:new-data-present\n') } catch {}
      return
    }

    fs.mkdirSync(USER_DIR, { recursive: true })
    copyDirRecursive(legacyDir, USER_DIR)
    fs.writeFileSync(marker, `migrated: ${new Date().toISOString()}\n`)
    console.log('[migrate] copied legacy Bailongma userData ->', USER_DIR)
  } catch (err) {
    console.warn('[migrate] legacy userData migration failed:', err?.message || err)
  }
}

function copyDirRecursive(src, dest) {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      fs.mkdirSync(d, { recursive: true })
      copyDirRecursive(s, d)
    } else if (entry.isFile()) {
      if (fs.existsSync(d)) continue // 不覆盖目标已有文件
      try { fs.copyFileSync(s, d) } catch (e) { console.warn('[migrate] skip file', entry.name, e?.message || e) }
    }
  }
}

const USER_DIR = app.getPath('userData')
migrateLegacyUserData()
const UI_LANGUAGE_FILE = path.join(USER_DIR, 'ui-language.json')

function normalizeUiLanguage(value) {
  const locale = String(value || '').trim().replaceAll('_', '-').toLowerCase()
  if (locale === 'en' || locale.startsWith('en-')) return 'en-US'
  if (locale === 'zh' || locale === 'zh-cn' || locale === 'zh-hans' || locale.startsWith('zh-hans-')) return 'zh-CN'
  return null
}

function readSavedUiLanguage() {
  try {
    const parsed = JSON.parse(fs.readFileSync(UI_LANGUAGE_FILE, 'utf8'))
    return normalizeUiLanguage(parsed?.locale)
  } catch {
    return null
  }
}

let nativeUiLanguage = readSavedUiLanguage()

function getNativeUiLanguage() {
  if (nativeUiLanguage) return nativeUiLanguage
  try { nativeUiLanguage = normalizeUiLanguage(app.getLocale()) } catch {}
  return nativeUiLanguage || 'zh-CN'
}

const NATIVE_UI_MESSAGES = Object.freeze({
  'zh-CN': { showMain: '显示主界面', quit: '退出' },
  'en-US': { showMain: 'Show Main Window', quit: 'Quit' },
})

function nativeUiText(key) {
  return NATIVE_UI_MESSAGES[getNativeUiLanguage()]?.[key] || NATIVE_UI_MESSAGES['zh-CN'][key] || key
}

function setNativeUiLanguage(locale) {
  const normalized = normalizeUiLanguage(locale)
  if (!normalized) throw new Error(`Unsupported UI locale: ${locale}`)
  const changed = nativeUiLanguage !== normalized
  nativeUiLanguage = normalized
  if (changed || !fs.existsSync(UI_LANGUAGE_FILE)) {
    try {
      const tmp = `${UI_LANGUAGE_FILE}.tmp`
      fs.writeFileSync(tmp, JSON.stringify({ locale: normalized }, null, 2), 'utf8')
      fs.renameSync(tmp, UI_LANGUAGE_FILE)
    } catch (error) {
      console.warn('[ui-language] failed to persist locale:', error?.message || error)
    }
  }
  refreshTrayContextMenu()
  return normalized
}

const CODE_ROOT = app.getAppPath()
const RESOURCE_ROOT = CODE_ROOT
const BACKEND_ENTRY = path.join(CODE_ROOT, 'src', 'index.js')
const STARTUP_PAGE = path.join(__dirname, 'startup.html')
const BUNDLED_NODE_EXECUTABLE = configureBundledNodeRuntime({
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  projectRoot: CODE_ROOT,
})

function isTlsBackend() {
  return Boolean(
    process.env.ELLA_TLS_PFX
    || (process.env.ELLA_TLS_CERT && process.env.ELLA_TLS_KEY)
  )
}

function backendUrl(port, pathname = '/') {
  return `${isTlsBackend() ? 'https' : 'http'}://127.0.0.1:${port}${pathname}`
}

app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
  try {
    const parsed = new URL(url)
    if (isTlsBackend() && ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) {
      event.preventDefault()
      callback(true)
      return
    }
  } catch {}
  callback(false)
})

const STARTUP_STEPS = [
  { id: 'port', label: '准备本地端口', detail: '锁定 3721 或备用端口' },
  { id: 'core', label: '启动本地核心', detail: '加载 Ella runtime' },
  { id: 'resources', label: '准备工作区', detail: '复制沙箱与音乐资源' },
  { id: 'tools', label: '加载工具槽', detail: '恢复已安装能力' },
  { id: 'api', label: '启动本地 API', detail: 'HTTP / SSE / WebSocket' },
]

const startupProgressState = {
  startedAt: Date.now(),
  updatedAt: Date.now(),
  completed: false,
  failed: false,
  percent: 0,
  activeStepId: null,
  message: '正在打开 Ella',
  steps: STARTUP_STEPS.map(step => ({ ...step, status: 'pending', startedAt: null, endedAt: null })),
}

function cloneStartupProgressState() {
  return {
    ...startupProgressState,
    steps: startupProgressState.steps.map(step => ({ ...step })),
  }
}

function recalcStartupPercent() {
  if (startupProgressState.completed) return 100
  const done = startupProgressState.steps.filter(step => step.status === 'done').length
  const hasRunning = startupProgressState.steps.some(step => step.status === 'running')
  return Math.min(99, Math.round(((done + (hasRunning ? 0.45 : 0)) / startupProgressState.steps.length) * 100))
}

function sendStartupProgress() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('startup:progress', cloneStartupProgressState())
}

function emitStartupProgress(update = {}) {
  const now = Date.now()
  let visibleUpdate = false
  if (update.id) {
    let step = startupProgressState.steps.find(item => item.id === update.id)
    if (!step) {
      if (!update.completed && !update.error && update.status !== 'error') return cloneStartupProgressState()
    } else {
      visibleUpdate = true
      if (update.label) step.label = update.label
      if (update.detail) step.detail = update.detail
      if (update.status) {
        step.status = update.status
        if (update.status === 'running' && !step.startedAt) step.startedAt = now
        if (update.status === 'done' || update.status === 'error') step.endedAt = now
        if (update.status === 'running') startupProgressState.activeStepId = step.id
      }
    }
  }
  if (update.message && (visibleUpdate || update.completed || update.error || update.status === 'error')) startupProgressState.message = update.message
  if (update.status === 'error' || update.error) {
    startupProgressState.failed = true
    startupProgressState.message = update.message || '启动失败'
  }
  if (update.completed) {
    startupProgressState.completed = true
    startupProgressState.percent = 100
    startupProgressState.message = update.message || '启动完成'
  } else {
    startupProgressState.percent = recalcStartupPercent()
  }
  startupProgressState.updatedAt = now
  sendStartupProgress()
  return cloneStartupProgressState()
}

global.ellaStartupProgress = emitStartupProgress

function getAppIconPath({ trayIcon = false } = {}) {
  if (IS_WIN) return path.join(RESOURCE_ROOT, 'build', 'icon.ico')
  if (IS_MAC) return path.join(RESOURCE_ROOT, 'build', 'icon.png')
  if (IS_LINUX) return path.join(RESOURCE_ROOT, 'build', 'icon.png')
  return path.join(RESOURCE_ROOT, 'build', trayIcon ? 'icon.png' : 'icon.png')
}

function createTrayImage() {
  const trayImage = nativeImage.createFromPath(getAppIconPath({ trayIcon: true }))
  if (!IS_MAC) return trayImage

  // macOS does not scale an oversized status item for us. Passing the 512px app
  // icon directly makes the tray item (and its menu) hundreds of pixels wide.
  // Keep the full-colour icon instead of treating its opaque background as a
  // template mask, and constrain only the macOS tray copy to the menu-bar size.
  return trayImage.resize({ width: 16, height: 16, quality: 'best' })
}

const SCREENSHOT_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'])

function imageMimeForPath(filePath = '') {
  switch (path.extname(filePath).toLowerCase()) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.webp':
      return 'image/webp'
    case '.bmp':
      return 'image/bmp'
    case '.gif':
      return 'image/gif'
    default:
      return 'image/png'
  }
}

function addExistingDir(out, dir) {
  if (!dir) return
  try {
    const resolved = path.resolve(dir)
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) out.add(resolved)
  } catch {}
}

function collectSystemScreenshotDirs() {
  const dirs = new Set()
  try { addExistingDir(dirs, path.join(app.getPath('pictures'), 'Screenshots')) } catch {}

  const home = process.env.USERPROFILE || process.env.HOME || ''
  addExistingDir(dirs, path.join(home, 'Pictures', 'Screenshots'))

  const localAppData = process.env.LOCALAPPDATA || (home ? path.join(home, 'AppData', 'Local') : '')
  const packagesDir = localAppData ? path.join(localAppData, 'Packages') : ''
  addExistingDir(dirs, path.join(packagesDir, 'MicrosoftWindows.Client.CBS_cw5n1h2txyewy', 'TempState', 'ScreenClip'))
  addExistingDir(dirs, path.join(packagesDir, 'Microsoft.ScreenSketch_8wekyb3d8bbwe', 'TempState'))
  addExistingDir(dirs, path.join(packagesDir, 'Microsoft.ScreenSketch_8wekyb3d8bbwe', 'TempState', 'ScreenClip'))
  addExistingDir(dirs, path.join(packagesDir, 'Microsoft.Windows.SnippingTool_8wekyb3d8bbwe', 'TempState'))
  addExistingDir(dirs, path.join(packagesDir, 'Microsoft.Windows.SnippingTool_8wekyb3d8bbwe', 'TempState', 'ScreenClip'))

  try {
    for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      if (!/(ScreenSketch|SnippingTool|Client\.CBS)/i.test(entry.name)) continue
      const base = path.join(packagesDir, entry.name, 'TempState')
      addExistingDir(dirs, base)
      addExistingDir(dirs, path.join(base, 'ScreenClip'))
    }
  } catch {}

  return [...dirs]
}

function collectImageFiles(dir, { depth = 0 } = {}) {
  const files = []
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return files }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (depth > 0) files.push(...collectImageFiles(full, { depth: depth - 1 }))
      continue
    }
    if (!entry.isFile()) continue
    if (!SCREENSHOT_IMAGE_EXTS.has(path.extname(entry.name).toLowerCase())) continue
    try {
      const stat = fs.statSync(full)
      files.push({ path: full, mtimeMs: stat.mtimeMs, size: stat.size })
    } catch {}
  }
  return files
}

function findLatestSystemScreenshotFile({ maxAgeMs = 15 * 60 * 1000 } = {}) {
  const cutoff = Date.now() - Math.max(0, Number(maxAgeMs) || 0)
  const candidates = []
  for (const dir of collectSystemScreenshotDirs()) {
    const depth = /TempState|ScreenClip/i.test(dir) ? 2 : 0
    for (const file of collectImageFiles(dir, { depth })) {
      if (maxAgeMs && file.mtimeMs < cutoff) continue
      candidates.push(file)
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return candidates[0] || null
}

function fileImageToDataUrl(filePath) {
  const bytes = fs.readFileSync(filePath)
  return `data:${imageMimeForPath(filePath)};base64,${bytes.toString('base64')}`
}

// 持久化日志：把 console.* 镜像到 USER_DIR/logs/ella.log，
// 安装版没有 stdout 的情况下，卡死/崩溃后还能 tail 这个文件复盘。
// 简易 rotate：> 5MB 时把当前文件改名 .old（覆盖上一份 .old），下次写入重开。
const LOG_DIR = path.join(USER_DIR, 'logs')
const LOG_FILE = path.join(LOG_DIR, 'ella.log')
const LOG_FILE_OLD = path.join(LOG_DIR, 'ella.old.log')
const LOG_MAX_BYTES = 5 * 1024 * 1024
try { fs.mkdirSync(LOG_DIR, { recursive: true }) } catch {}
function rotateLogIfNeeded() {
  try {
    const stat = fs.statSync(LOG_FILE)
    if (stat.size > LOG_MAX_BYTES) {
      try { fs.rmSync(LOG_FILE_OLD, { force: true }) } catch {}
      try { fs.renameSync(LOG_FILE, LOG_FILE_OLD) } catch {}
    }
  } catch {}
}
function writeLog(level, args) {
  let line
  try {
    line = args.map(a => {
      if (typeof a === 'string') return a
      if (a instanceof Error) return a.stack || a.message
      try { return JSON.stringify(a) } catch { return String(a) }
    }).join(' ')
  } catch { line = '[log-serialize-failed]' }
  const ts = new Date().toISOString()
  const out = `${ts} [${level}] ${line}\n`
  try { fs.appendFileSync(LOG_FILE, out) } catch {}
}
// Hijack 一次就够；后端 import 在同一进程，console.* 引用的是同一个 console 对象。
// 把原始方法存起来，appendFile 失败时仍能输出到 stdout/stderr（开发模式可见）。
;(function installLogHijack() {
  const levels = ['log', 'info', 'warn', 'error', 'debug']
  for (const level of levels) {
    const original = console[level]?.bind(console) || (() => {})
    console[level] = (...args) => {
      try { original(...args) } catch {}
      try {
        rotateLogIfNeeded()
        writeLog(level, args)
      } catch {}
    }
  }
})()
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason instanceof Error ? (reason.stack || reason.message) : String(reason))
})
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err?.stack || err?.message || String(err))
})
console.log(`[main] Ella ${app.getVersion()} starting, logs → ${LOG_FILE}`)

// ── GPU 适配器偏好（Windows 多显卡：核显 + 独显笔记本） ──
// Windows 的逐应用显卡偏好存在 HKCU\...\DirectX\UserGpuPreferences
// （与系统设置→屏幕→显示卡的逐应用选项同源），这里按 config 替自己的 exe 维护一条：
//   'discrete'=2 高性能（独显） 'integrated'=1 省电（核显） 'system'=删除条目跟随系统（默认）
// config.json 顶级字段 gpuPreference 可改。
//
// 默认跟随系统（= Optimus 上落核显）是实测出来的：v2.1.399 试过默认独显优先，
// MX450 上 3D 只占 9% 却另付 10% 的 copy 引擎过路费——屏幕物理接在核显上，
// 独显画完每帧都要拷回核显显示；且只要有持续动画独显就永远无法断电休眠，
// 薄本上常驻 77°C。点阵球节流/抽稀之后渲染负载核显随手就能扛，独显得不偿失。
// 'discrete' 留作大屏/高分辨率重负载场景的手动开关。
// 该键在 GPU 进程创建 D3D 设备时读取——这里在启动最早期同步写入，
// 但首次变更仍可能晚于 GPU 进程拉起，此时要到下次启动才真正切换适配器。
function applyGpuPreference() {
  if (!IS_WIN) return
  let pref = 'system'
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(USER_DIR, 'config.json'), 'utf-8'))
    if (['discrete', 'integrated', 'system'].includes(cfg?.gpuPreference)) pref = cfg.gpuPreference
  } catch {}
  const KEY = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
  const { execFileSync } = require('child_process')
  try {
    if (pref === 'system') {
      // 交还系统默认。条目本不存在时 reg 会报错——吞掉即可（结果一样）
      try { execFileSync('reg.exe', ['delete', KEY, '/v', process.execPath, '/f'], { stdio: 'ignore', windowsHide: true }) } catch {}
    } else {
      const value = pref === 'integrated' ? 'GpuPreference=1;' : 'GpuPreference=2;'
      execFileSync('reg.exe', ['add', KEY, '/v', process.execPath, '/t', 'REG_SZ', '/d', value, '/f'], { stdio: 'ignore', windowsHide: true })
    }
    console.log(`[main] GPU 偏好已应用: ${pref}`)
  } catch (e) {
    console.warn('[main] 写入 GPU 偏好失败（不影响启动）:', e.message)
  }
}
applyGpuPreference()

let mainWindow = null
const browserEmbedSenderGuard = createTrustedWindowSenderGuard({
  getMainWindow: () => mainWindow,
})

// ── Ella 内置浏览器（白龙马官方 WebContentsView 宿主移植，命名统一为 Ella）──
const embeddedBrowserSession = () => session.fromPartition(BROWSER_EMBED_PARTITION)
const browserDataStore = createBrowserDataStore({
  historyFile: path.join(USER_DIR, 'browser', 'history.json'),
  getSession: embeddedBrowserSession,
})
async function assertEmbeddedBrowserNavigationAllowed(url) {
  const [{ assertWebUrlAllowed }, { config: runtimeConfig }] = await Promise.all([
    import(pathToFileURL(path.join(CODE_ROOT, 'src', 'capabilities', 'tools', 'web', 'url-policy.js')).href),
    import(pathToFileURL(path.join(CODE_ROOT, 'src', 'config.js')).href),
  ])
  return assertWebUrlAllowed(url, {
    allowPrivateNetwork: () => runtimeConfig.security?.browserPrivateNetwork === true,
  })
}
const browserEmbedHost = createBrowserEmbedHost({
  WebContentsView,
  View,
  BrowserWindow,
  BaseWindow,
  downloadDirectory: app.getPath('downloads'),
  isAppQuitting: () => app.isQuiting === true,
  onNavigation: entry => browserDataStore.recordVisit(entry),
  onDownload: event => {
    if (app.isQuiting === true) return
    try { globalThis.ellaBrowserDownloadEventSink?.(event) }
    catch (error) { console.warn('[browser-embed] download notification failed:', error?.message || error) }
  },
  assertNavigationAllowed: assertEmbeddedBrowserNavigationAllowed,
  nativeRequestGuard: true,
})

function readDevToolsActivePort() {
  try {
    const [line] = fs.readFileSync(path.join(USER_DIR, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)
    const port = Number(line)
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null
  } catch { return null }
}

function readLocalJson(port, pathname) {
  return new Promise((resolve, reject) => {
    const request = http.get({ hostname: '127.0.0.1', port, path: pathname, timeout: 2_000 }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
        catch (error) { reject(error) }
      })
    })
    request.on('timeout', () => request.destroy(new Error('CDP target lookup timed out')))
    request.on('error', reject)
  })
}

async function resolveBrowserEmbedCdpTarget() {
  const target = browserEmbedHost.getTarget()
  if (!target) return null
  const port = readDevToolsActivePort()
  if (!port) return { ...target, cdpEndpoint: null, targetId: null }
  const cdpEndpoint = `http://127.0.0.1:${port}`
  try {
    const targets = await readLocalJson(port, '/json/list')
    const match = Array.isArray(targets)
      ? targets.find(candidate => {
          if (!candidate?.id) return false
          try { return webContents.fromDevToolsTargetId(candidate.id)?.id === target.webContentsId }
          catch { return false }
        })
      : null
    return { ...target, cdpEndpoint, targetId: match?.id || null }
  } catch (error) {
    console.warn('[browser-embed] unable to resolve CDP target:', error?.message || error)
    return { ...target, cdpEndpoint, targetId: null }
  }
}

// 后端通过 globalThis.ellaChromeBridge 取内置浏览器的 CDP endpoint 与下载/状态控制
globalThis.ellaChromeBridge = Object.freeze({
  ensureEndpoint: async () => {
    if (!browserEmbedHost.getTarget() && mainWindow && !mainWindow.isDestroyed()) {
      await browserEmbedHost.prime(mainWindow)
    }
    const target = await resolveBrowserEmbedCdpTarget()
    if (!target?.cdpEndpoint || !target?.targetId) {
      throw new Error('Ella live browser DevTools target is unavailable')
    }
    return target.cdpEndpoint
  },
  getTarget: async () => resolveBrowserEmbedCdpTarget(),
  show: async (options = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false
    await browserEmbedHost.update(mainWindow, {
      visible: true,
      mode: 'window',
      interactive: true,
      ...(options.url ? { url: options.url } : {}),
    })
    return true
  },
  hide: async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false
    await browserEmbedHost.hide(mainWindow)
    return true
  },
  closePage: () => browserEmbedHost.closePage(),
  recoverPage: async () => {
    try { browserEmbedHost.closePage() } catch {}
    if (mainWindow && !mainWindow.isDestroyed()) await browserEmbedHost.prime(mainWindow)
    return true
  },
  clearData: options => browserDataStore.clearData(options),
  getState: () => browserEmbedHost.getTarget(),
  getDownloads: () => browserEmbedHost.getDownloads(),
  waitForDownloadChange: options => browserEmbedHost.waitForDownloadChange(options),
  controlDownload: (downloadId, action) => browserEmbedHost.controlDownload(downloadId, action),
  setDownloadNotificationContext: context => browserEmbedHost.setDownloadNotificationContext(context),
})
const safeStorageNotice = createSafeStorageNotice({
  dialog,
  platform: PLATFORM,
  consentFile: path.join(USER_DIR, 'safe-storage-consent.json'),
  parentWindow: () => (
    mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
  ),
})
globalThis.ellaRequestSafeStorageAccessSync = purpose => (
  safeStorageNotice.requestSync(purpose)
)
let backendPort = 0
let tray = null
let focusBannerWindow = null
let terminalStreamWindow = null
let terminalStreamWindowStreamId = null
let terminalStreamWindowHoldOpen = false
let fileViewerWindow = null
let wakeProbeWindow = null
let voiceOrbWindow = null
let jarvisChatWindow = null
let computerControlWindow = null
let controlOverlayWindow = null
let virtualCursorWindow = null
let virtualCursorHideTimer = null

// AI 虚拟鼠标：与用户真实鼠标完全分离，白色虚线箭头，多光标并发，操作完成自动隐藏
// 后端 src/virtual-cursor.js 通过 globalThis.ellaVirtualCursorBridge 发 cursor/hide 事件
const virtualCursorBridge = new EventEmitter()
globalThis.ellaVirtualCursorBridge = virtualCursorBridge

// 后端通过 global.focusBannerBridge 控制横幅窗口
const focusBannerBridge = new EventEmitter()
global.focusBannerBridge = focusBannerBridge
const terminalStreamBridge = new EventEmitter()
global.terminalStreamBridge = terminalStreamBridge
// 独立文件查看器窗口：后端或渲染层 emit fileViewerBridge('open') 唤起，复用命令窗口避让体系
const fileViewerBridge = new EventEmitter()
global.fileViewerBridge = fileViewerBridge
// 独立普通对话窗口：后端 emit jarvisChatBridge('open'/'close') 唤起，与主窗口共享上下文
const jarvisChatBridge = new EventEmitter()
global.jarvisChatBridge = jarvisChatBridge
global.getEllaWindowLayoutSnapshot = getEllaWindowLayoutSnapshot
global.ellaAppControl = {
  restart() {
    console.log('[main] restart requested')
    app.isQuiting = true
    app.relaunch()
    app.quit()
  },
}

if (IS_WIN) {
  app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID)
}

function sendUpdaterStatus(payload = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('updater:status', {
    currentVersion: app.getVersion(),
    ...payload,
  })
}

const EXPECTED_BETTER_SQLITE3_VERSION = require('../package.json').dependencies?.['better-sqlite3']

function validatePackagedNativeModules() {
  if (IS_DEV) return
  const appPath = app.getAppPath()
  if (!appPath || !appPath.endsWith('.asar')) return

  const unpackedRoot = `${appPath}.unpacked`
  const moduleRoot = path.join(unpackedRoot, 'node_modules', 'better-sqlite3')
  const virtualModuleRoot = path.join(appPath, 'node_modules', 'better-sqlite3')
  const nativePath = path.join(moduleRoot, 'build', 'Release', 'better_sqlite3.node')
  const issues = []

  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(EXPECTED_BETTER_SQLITE3_VERSION || '')) {
    issues.push(`better-sqlite3 must use an exact package version; found ${EXPECTED_BETTER_SQLITE3_VERSION || 'missing'}`)
  }

  try {
    const nativeStat = fs.statSync(nativePath)
    if (!nativeStat.isFile() || nativeStat.size < 1024) {
      issues.push(`Invalid native binding: ${nativePath}`)
    }
  } catch {
    issues.push(`Missing native binding: ${nativePath}`)
  }

  const packagePath = path.join(virtualModuleRoot, 'package.json')
  try {
    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf-8'))
    if (pkg?.version !== EXPECTED_BETTER_SQLITE3_VERSION) {
      issues.push(`Unexpected better-sqlite3 version ${pkg?.version || 'unknown'}; expected ${EXPECTED_BETTER_SQLITE3_VERSION}`)
    }
  } catch (err) {
    issues.push(`Unreadable better-sqlite3 package.json: ${err.message}`)
  }

  for (const rel of ['lib/index.js', 'lib/database.js', 'lib/sqlite-error.js']) {
    const filePath = path.join(virtualModuleRoot, rel)
    if (!fs.existsSync(filePath)) issues.push(`Incomplete better-sqlite3 package, missing: ${filePath}`)
  }

  const obsoleteNativePath = path.join(virtualModuleRoot, 'lib', 'better_sqlite3.node')
  if (fs.existsSync(obsoleteNativePath)) {
    issues.push(`Conflicting obsolete native binding layout found: ${obsoleteNativePath}`)
  }

  if (issues.length) {
    throw new Error(`Packaged native module integrity check failed:\n${issues.join('\n')}\nPlease close Ella and reinstall it with the official installer.`)
  }
}

async function bootstrapBackend(port) {
  process.env.ELLA_USER_DIR ||= USER_DIR
  process.env.ELLA_RESOURCES_DIR ||= RESOURCE_ROOT
  process.env.ELLA_PORT = String(port)
  validatePackagedNativeModules()
  // 融合版：在后端 config.js 模块初始化前植入内置 Key（带 Key 版），
  // 否则 config 内存态已锁死 needsActivation=true，开箱即用的目标达不到。
  try {
    const r = seedBundledKeysPreload(USER_DIR, RESOURCE_ROOT)
    console.log('[fusion] preload key seed:', r && r.seeded ? 'OK' : (r && r.reason))
  } catch (e) { console.warn('[fusion] preload key seed failed:', e?.message) }
  await import(pathToFileURL(BACKEND_ENTRY).href)
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
  process.exit(0)
}

function isLanAccessConfigured() {
  if (/^(1|true|yes|on)$/i.test(String(process.env.ELLA_ALLOW_LAN || '').trim())) return true
  const userDir = process.env.ELLA_USER_DIR?.trim() || USER_DIR
  try {
    const stored = JSON.parse(fs.readFileSync(path.join(userDir, 'config.json'), 'utf8'))
    return stored?.network?.allowLanAccess === true
  } catch {
    return false
  }
}

async function findFreePort(preferred = 3721, host = '127.0.0.1') {
  for (const port of [preferred, 0]) {
    try {
      const actual = await new Promise((resolve, reject) => {
        const server = net.createServer()
        server.once('error', reject)
        server.listen(port, host, () => {
          const address = server.address()
          server.close(() => resolve(address.port))
        })
      })
      return actual
    } catch {}
  }
  throw new Error('Unable to find a free local port')
}

function waitForBackend(port, timeoutMs = 30000) {
  const startedAt = Date.now()
  const url = backendUrl(port, '/activation-status')
  let lastProbe = 'no probe completed'

  return new Promise((resolve, reject) => {
    const tick = () => {
      if (Date.now() - startedAt > timeoutMs) {
        reject(new Error(`Backend startup timed out on port ${port}. Last probe: ${lastProbe}`))
        return
      }

      const client = isTlsBackend() ? https : http
      const options = isTlsBackend() ? { rejectUnauthorized: false } : undefined
      const req = client.get(url, options, res => {
        res.resume()
        lastProbe = `HTTP ${res.statusCode || 'unknown'} from ${url}`
        resolve()
      })
      req.on('error', err => {
        lastProbe = err?.message || String(err)
        setTimeout(tick, 300)
      })
      req.setTimeout(1500, () => {
        lastProbe = `timeout waiting for ${url}`
        req.destroy()
        setTimeout(tick, 300)
      })
    }

    tick()
  })
}

async function loadStartupPage(targetWindow = mainWindow) {
  if (!targetWindow || targetWindow.isDestroyed()) return
  emitStartupProgress({ id: 'window', status: 'running', message: '正在打开桌面窗口' })
  await targetWindow.loadFile(STARTUP_PAGE, { query: { lang: getNativeUiLanguage() } })
  emitStartupProgress({ id: 'window', status: 'done', message: '桌面窗口已打开' })
}

async function loadMainApp(targetWindow = mainWindow) {
  if (!targetWindow || targetWindow.isDestroyed()) return
  if (!backendPort) throw new Error('Backend port is not ready')
  emitStartupProgress({ id: 'interface', status: 'running', message: '正在进入界面' })
  await targetWindow.loadURL(backendUrl(backendPort, '/'))
  emitStartupProgress({ id: 'interface', status: 'done', completed: true, message: '启动完成' })
}

async function createWindow({
  loadStartup = true,
  show = true,
  assignAsMain = true,
  bounds = null,
  beforeLoad = null,
} = {}) {
  const window = new BrowserWindow({
    ...(bounds || { width: 1280, height: 840 }),
    minWidth: 320,
    minHeight: 480,
    show,
    backgroundColor: IS_WIN ? '#00000000' : '#0b0b0e',
    title: 'Ella',
    icon: getAppIconPath(),
    ...(IS_WIN ? {
      titleBarStyle: 'hidden',
      titleBarOverlay: windowsTitleBarOverlay(),
      // Windows 上 BrowserWindow 的 roundedCorners 只对 macOS 生效，要让窗口
      // 外框出现圆角只能走透明窗口（用户反馈窗口四角是直角、与系统其他窗口
      // 不一致）。代价：系统阴影由窗口内 CSS 自行绘制。
      // 圆角与「最大化时去圆角」由页面内 design-system.css 的 body 规则负责。
      transparent: true,
    } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
      // 后台唤醒会话：主窗口隐藏到托盘时仍在跑实时 ASR + 唤醒计时器(10s 监听/自动发送/看门狗)。
      // 默认隐藏窗口的 timer/rAF 会被节流到 ~1Hz，会拖垮这些计时器 —— 关掉节流保证后台照常工作。
      backgroundThrottling: false,
      // 唤醒由后台命中触发(无用户手势),开麦的 AudioContext 默认会因自动播放策略停在 suspended、
      // 采不到音频。放开手势要求,保证后台唤醒能直接开麦(与 wake-probe 耳朵窗同理);
      // 顺带让语音助手的 TTS 也能无手势自动播放。
      autoplayPolicy: 'no-user-gesture-required',
    },
  })

  // 授予麦克风权限（语音输入需要）
  if (assignAsMain) mainWindow = window
  if (typeof beforeLoad === 'function') beforeLoad(window)

  window.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media') return callback(true)
    callback(false)
  })
  window.webContents.session.setPermissionCheckHandler((webContents, permission) => {
    if (permission === 'media') return true
    return false
  })

  // 窗口级快捷键（不用 globalShortcut，避免劫持其他应用的 F11/Ctrl+R 等）
  //   F12      → 切换主界面 DevTools
  //   F11      → 切换全屏
  //   Ctrl+R   → reload（仅 dev）
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12') {
      window.webContents.toggleDevTools()
      event.preventDefault()
      return
    }
    if (input.key === 'F11') {
      window.setFullScreen(!window.isFullScreen())
      event.preventDefault()
      return
    }
    if (IS_DEV && (input.control || input.meta) && input.key.toLowerCase() === 'r') {
      window.webContents.reload()
      event.preventDefault()
      return
    }
  })

  const sendFullScreenState = (fullscreen) => {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return
    window.webContents.send('window:fullscreen-changed', Boolean(fullscreen))
  }
  window.on('enter-full-screen', () => sendFullScreenState(true))
  window.on('leave-full-screen', () => sendFullScreenState(false))

  // 窗口圆角：透明窗口在最大化/全屏时四角必须去掉圆角，否则屏幕边缘会露出
  // 四小块透明缺口。同步状态给页面，由 design-system.css 切 class。
  const sendWindowShape = () => {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return
    try {
      window.webContents.send('window:shape-changed', {
        maximized: window.isMaximized(),
        fullscreen: window.isFullScreen(),
      })
    } catch {}
  }
  window.on('maximize', sendWindowShape)
  window.on('unmaximize', sendWindowShape)
  window.on('enter-full-screen', sendWindowShape)
  window.on('leave-full-screen', sendWindowShape)
  window.webContents.on('did-finish-load', sendWindowShape)

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url)
      return { action: 'deny' }
    }
    return { action: 'allow' }
  })

  try {
    if (loadStartup) {
      await loadStartupPage(window)
    } else if (backendPort) {
      await loadMainApp(window)
    }
  } catch (err) {
    if (window === mainWindow) mainWindow = null
    if (!window.isDestroyed()) window.destroy()
    throw err
  }
  // Windows/Linux 关闭主窗口时最小化到托盘；macOS 允许销毁窗口，Dock/托盘可重建。
  window.on('close', (e) => {
    if (window === mainWindow && !app.isQuiting && !IS_MAC) {
      e.preventDefault()
      window.hide()
    }
  })

  window.on('closed', () => {
    if (window === mainWindow) {
      browserEmbedHost.releaseWindow(window)
      mainWindow = null
    }
  })

  return window
}

async function replaceStartupWithMainApp() {
  const startupWindow = mainWindow
  const hasStartupWindow = startupWindow && !startupWindow.isDestroyed()
  const bounds = hasStartupWindow ? startupWindow.getBounds() : null
  const wasMaximized = Boolean(hasStartupWindow && startupWindow.isMaximized())
  const wasFullScreen = Boolean(hasStartupWindow && startupWindow.isFullScreen())
  let readyWindow = null

  try {
    // Keep the startup renderer visible while the main renderer navigates and
    // paints off-screen. This prevents Chromium from exposing a partial white
    // surface during the file:// -> http:// renderer swap on Windows.
    // Register only this exact renderer as the pending successor before its
    // main-app page loads. The page initializes browser-embed state during
    // did-finish-load, while the visible startup window remains mainWindow.
    // Unrelated windows remain rejected by the sender guard.
    readyWindow = await createWindow({
      loadStartup: false,
      show: false,
      assignAsMain: false,
      bounds,
      beforeLoad: window => {
        browserEmbedSenderGuard.trustReplacement(window)
        window.once('closed', () => browserEmbedSenderGuard.revokeReplacement(window))
      },
    })
    await readyWindow.webContents.executeJavaScript(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      true,
    )

    const shouldShow = !hasStartupWindow || startupWindow.isVisible()
    mainWindow = readyWindow
    browserEmbedSenderGuard.revokeReplacement(readyWindow)
    if (wasFullScreen) readyWindow.setFullScreen(true)
    else if (wasMaximized) readyWindow.maximize()
    if (shouldShow) {
      readyWindow.show()
      readyWindow.focus()
    }

    if (hasStartupWindow && !startupWindow.isDestroyed()) startupWindow.destroy()
  } catch (err) {
    if (readyWindow) browserEmbedSenderGuard.revokeReplacement(readyWindow)
    if (readyWindow && !readyWindow.isDestroyed()) readyWindow.destroy()
    throw err
  }
}

async function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    await createWindow({ loadStartup: !backendPort })
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
}

function setupTray() {
  const trayImage = createTrayImage()
  tray = new Tray(trayImage)
  tray.setToolTip('Ella')

  refreshTrayContextMenu()
  // 单击/双击托盘都唤出主窗口：Windows 用户习惯单击，macOS 单击也生效。
  // showMainWindow() 幂等（已显示则仅 focus），重复触发无害，无需按平台区分绑定。
  tray.on('click', () => { showMainWindow().catch(() => {}) })
  tray.on('double-click', () => { showMainWindow().catch(() => {}) })
}

function refreshTrayContextMenu() {
  if (!tray || tray.isDestroyed()) return
  const contextMenu = Menu.buildFromTemplate([
    {
      label: nativeUiText('showMain'),
      click: () => { showMainWindow().catch(() => {}) },
    },
    { type: 'separator' },
    {
      label: nativeUiText('quit'),
      click: () => {
        app.isQuiting = true
        app.quit()
      },
    },
  ])

  tray.setContextMenu(contextMenu)
}

function createFocusBannerWindow({ task = '', current_step = '', tasks = [] } = {}) {
  if (focusBannerWindow && !focusBannerWindow.isDestroyed()) {
    focusBannerWindow.webContents.send('focus-banner:update', { task, current_step, tasks })
    return
  }

  // 跟随主窗口所在显示器（主窗口不可见时取鼠标所在屏幕），多屏下横幅不会跑到另一块屏幕。
  const { workArea } = getDisplayForTerminalWindow()

  focusBannerWindow = new BrowserWindow({
    width: 280,
    height: 60,
    x: Math.round(workArea.x + workArea.width / 2 - 140),
    y: workArea.y + 48,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    focusable: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'focus-banner-preload.cjs'),
    },
  })

  // 给 banner 窗口的 session 也授权麦克风
  focusBannerWindow.webContents.session.setPermissionRequestHandler((wc, permission, callback) => {
    if (permission === 'media') return callback(true)
    callback(false)
  })
  focusBannerWindow.webContents.session.setPermissionCheckHandler((wc, permission) => {
    if (permission === 'media') return true
    return false
  })

  focusBannerWindow.loadURL(backendUrl(backendPort, `/focus-banner.html?lang=${encodeURIComponent(getNativeUiLanguage())}`))

  focusBannerWindow.webContents.once('did-finish-load', () => {
    if (!focusBannerWindow || focusBannerWindow.isDestroyed()) return
    // 先发端口配置，让语音识别结果能发回后端
    focusBannerWindow.webContents.send('focus-banner:config', { port: backendPort, secure: isTlsBackend() })
    focusBannerWindow.webContents.send('focus-banner:update', { task, current_step, tasks })
    autoResizeBannerWindow()
  })

  focusBannerWindow.on('closed', () => {
    focusBannerWindow = null
  })
}

function autoResizeBannerWindow() {
  if (!focusBannerWindow || focusBannerWindow.isDestroyed()) return
  focusBannerWindow.webContents.executeJavaScript(`
    (() => {
      const b = document.getElementById('banner')
      return b ? { w: b.offsetWidth, h: b.offsetHeight } : null
    })()
  `).then(size => {
    if (!size || !focusBannerWindow || focusBannerWindow.isDestroyed()) return
    const padW = 0
    const padH = 0
    focusBannerWindow.setSize(Math.max(160, size.w + padW), Math.max(40, size.h + padH))
  }).catch(() => {})
}

// Focus Banner IPC handlers
ipcMain.on('focus-banner:close', () => {
  if (focusBannerWindow && !focusBannerWindow.isDestroyed()) {
    focusBannerWindow.close()
    focusBannerWindow = null
  }
})

ipcMain.on('focus-banner:set-expanded', (_e, { expanded }) => {
  if (!focusBannerWindow || focusBannerWindow.isDestroyed()) return
  setTimeout(() => autoResizeBannerWindow(), 50)
})

ipcMain.on('focus-banner:request-resize', () => {
  setTimeout(() => autoResizeBannerWindow(), 30)
})

ipcMain.on('focus-banner:toggle-task', (_e, { idx, done }) => {
  // 任务勾选状态更改，横幅已在前端自行更新，无需额外操作
})

// 后端 bridge 事件监听
focusBannerBridge.on('command', ({ action, task, current_step, tasks }) => {
  if (action === 'show' || action === 'update') {
    createFocusBannerWindow({ task, current_step, tasks })
  }
})

focusBannerBridge.on('hide', () => {
  if (focusBannerWindow && !focusBannerWindow.isDestroyed()) {
    focusBannerWindow.close()
    focusBannerWindow = null
  }
})

// ─── 语音唤醒:隐藏"耳朵"窗口 + 主进程 KWS ───
// 隐藏窗口常开麦克风 → AudioWorklet 出 16kHz Float32 → IPC → 主进程 KeywordSpotter。
// 第一步只检测+写日志(USER_DIR/logs/wake-word.log),命中"Ella"不做其他动作。
const TERMINAL_STREAM_DEFAULT_WIDTH = 560
const TERMINAL_STREAM_DEFAULT_HEIGHT = 830
const TERMINAL_STREAM_MIN_WIDTH = 420
const TERMINAL_STREAM_MIN_HEIGHT = 420
const TERMINAL_STREAM_GAP = 16
const TERMINAL_STREAM_MARGIN = 12
const MAIN_WINDOW_SIDECAR_MIN_WIDTH = 900
const MAIN_WINDOW_SIDECAR_MIN_HEIGHT = 600

function clampNumber(value, min, max) {
  if (max < min) return min
  return Math.max(min, Math.min(max, value))
}

function rectRight(rect) {
  return rect.x + rect.width
}

function rectBottom(rect) {
  return rect.y + rect.height
}

function rectOverlapArea(a, b) {
  if (!a || !b) return 0
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(rectRight(a), rectRight(b))
  const y2 = Math.min(rectBottom(a), rectBottom(b))
  return Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
}

function roundBounds(bounds) {
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  }
}

function fitBoundsToWorkArea(bounds, workArea) {
  const width = clampNumber(
    Math.round(bounds.width || TERMINAL_STREAM_DEFAULT_WIDTH),
    Math.min(TERMINAL_STREAM_MIN_WIDTH, workArea.width),
    workArea.width
  )
  const height = clampNumber(
    Math.round(bounds.height || TERMINAL_STREAM_DEFAULT_HEIGHT),
    Math.min(TERMINAL_STREAM_MIN_HEIGHT, workArea.height),
    workArea.height
  )
  const x = clampNumber(
    Math.round(bounds.x ?? (workArea.x + workArea.width - width - TERMINAL_STREAM_MARGIN)),
    workArea.x,
    workArea.x + workArea.width - width
  )
  const y = clampNumber(
    Math.round(bounds.y ?? (workArea.y + TERMINAL_STREAM_MARGIN)),
    workArea.y,
    workArea.y + workArea.height - height
  )
  return { x, y, width, height }
}

function parseTerminalRequestedBounds(payload = {}) {
  const raw = payload && typeof payload.bounds === 'object' && payload.bounds
    ? payload.bounds
    : payload
  const out = {}
  for (const key of ['x', 'y', 'width', 'height']) {
    const value = Number(raw?.[key])
    if (Number.isFinite(value)) out[key] = value
  }
  return Object.keys(out).length > 0 ? out : null
}

function getDisplayForTerminalWindow(payload = {}) {
  const { screen } = require('electron')
  const requested = parseTerminalRequestedBounds(payload)
  if (Number.isFinite(requested?.x) && Number.isFinite(requested?.y)) {
    return screen.getDisplayNearestPoint({ x: Math.round(requested.x), y: Math.round(requested.y) })
  }
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
    return screen.getDisplayMatching(mainWindow.getBounds())
  }
  // 主窗口不可见时跟随鼠标所在屏幕，避免辅助窗口永远落在主显示器上找不到。
  try {
    const cursor = screen.getCursorScreenPoint()
    if (cursor) return screen.getDisplayNearestPoint(cursor)
  } catch {}
  return screen.getPrimaryDisplay()
}

function windowSnapshot(win) {
  if (!win || win.isDestroyed()) return null
  let bounds = null
  try { bounds = win.getBounds() } catch {}
  if (!bounds) return null
  const isTerminalStream = win === terminalStreamWindow
  const isFileViewer = win === fileViewerWindow
  const isMain = win === mainWindow
  return {
    id: win.id,
    kind: isTerminalStream ? 'terminal_stream' : (isFileViewer ? 'file_viewer' : (isMain ? 'main' : 'window')),
    terminal_stream_id: isTerminalStream ? terminalStreamWindowStreamId : undefined,
    title: win.getTitle(),
    visible: win.isVisible(),
    focused: win.isFocused(),
    minimized: win.isMinimized(),
    maximized: win.isMaximized(),
    fullscreen: win.isFullScreen(),
    bounds,
  }
}

function getEllaWindowLayoutSnapshot() {
  const { screen } = require('electron')
  const displays = screen.getAllDisplays().map(display => ({
    id: display.id,
    scaleFactor: display.scaleFactor,
    bounds: display.bounds,
    workArea: display.workArea,
  }))
  const windows = BrowserWindow.getAllWindows()
    .map(windowSnapshot)
    .filter(Boolean)
  const terminalStream = windows.find(win => win.kind === 'terminal_stream') || null
  const fileViewer = windows.find(win => win.kind === 'file_viewer') || null
  return { displays, windows, terminal_stream_window: terminalStream, file_viewer_window: fileViewer }
}

function visibleWindowBlockers(display, excludeWindow = null) {
  const { screen } = require('electron')
  return BrowserWindow.getAllWindows()
    .filter(win => win && win !== excludeWindow && !win.isDestroyed() && win.isVisible() && !win.isMinimized())
    .map(win => {
      const bounds = win.getBounds()
      return screen.getDisplayMatching(bounds).id === display.id ? bounds : null
    })
    .filter(Boolean)
}

function candidateFromRegion(region, desired, anchor = {}) {
  if (!region || region.width < TERMINAL_STREAM_MIN_WIDTH || region.height < TERMINAL_STREAM_MIN_HEIGHT) return null
  const width = Math.min(desired.width, region.width)
  const height = Math.min(desired.height, region.height)
  return fitBoundsToWorkArea({
    x: anchor.x ?? region.x,
    y: anchor.y ?? region.y,
    width,
    height,
  }, region)
}

function candidateForPlacement(placement, workArea, desired) {
  const width = Math.min(desired.width, workArea.width)
  const height = Math.min(desired.height, workArea.height)
  const cx = workArea.x + Math.round((workArea.width - width) / 2)
  const cy = workArea.y + Math.round((workArea.height - height) / 2)
  const right = workArea.x + workArea.width - width - TERMINAL_STREAM_MARGIN
  const bottom = workArea.y + workArea.height - height - TERMINAL_STREAM_MARGIN
  const left = workArea.x + TERMINAL_STREAM_MARGIN
  const top = workArea.y + TERMINAL_STREAM_MARGIN
  const key = String(placement || '').toLowerCase()

  if (key === 'right') return fitBoundsToWorkArea({ x: right, y: cy, width, height }, workArea)
  if (key === 'left') return fitBoundsToWorkArea({ x: left, y: cy, width, height }, workArea)
  if (key === 'bottom') return fitBoundsToWorkArea({ x: cx, y: bottom, width, height }, workArea)
  if (key === 'top') return fitBoundsToWorkArea({ x: cx, y: top, width, height }, workArea)
  if (key === 'top-left') return fitBoundsToWorkArea({ x: left, y: top, width, height }, workArea)
  if (key === 'top-right') return fitBoundsToWorkArea({ x: right, y: top, width, height }, workArea)
  if (key === 'bottom-left') return fitBoundsToWorkArea({ x: left, y: bottom, width, height }, workArea)
  if (key === 'bottom-right') return fitBoundsToWorkArea({ x: right, y: bottom, width, height }, workArea)
  if (key === 'center') return fitBoundsToWorkArea({ x: cx, y: cy, width, height }, workArea)
  return null
}

function scoreTerminalCandidate(bounds, blockers, mainBounds) {
  const totalOverlap = blockers.reduce((sum, blocker) => sum + rectOverlapArea(bounds, blocker), 0)
  const mainOverlap = rectOverlapArea(bounds, mainBounds)
  const area = Math.max(1, bounds.width * bounds.height)
  return (mainOverlap * 20) + (totalOverlap * 4) - (area / 1000)
}

function terminalFreeRegionCandidates(workArea, desired, mainBounds) {
  if (!mainBounds) return []
  const gap = TERMINAL_STREAM_GAP
  const regions = [
    {
      region: {
        x: rectRight(mainBounds) + gap,
        y: workArea.y,
        width: rectRight(workArea) - rectRight(mainBounds) - gap,
        height: workArea.height,
      },
      anchor: { x: rectRight(mainBounds) + gap, y: mainBounds.y },
    },
    {
      region: {
        x: workArea.x,
        y: workArea.y,
        width: mainBounds.x - workArea.x - gap,
        height: workArea.height,
      },
      anchor: { x: mainBounds.x - gap - desired.width, y: mainBounds.y },
    },
    {
      region: {
        x: workArea.x,
        y: rectBottom(mainBounds) + gap,
        width: workArea.width,
        height: rectBottom(workArea) - rectBottom(mainBounds) - gap,
      },
      anchor: { x: mainBounds.x, y: rectBottom(mainBounds) + gap },
    },
    {
      region: {
        x: workArea.x,
        y: workArea.y,
        width: workArea.width,
        height: mainBounds.y - workArea.y - gap,
      },
      anchor: { x: mainBounds.x, y: mainBounds.y - gap - desired.height },
    },
  ]

  return regions
    .map(item => candidateFromRegion(item.region, desired, item.anchor))
    .filter(Boolean)
}

function maybeArrangeMainAndTerminalSidecar(workArea, desired) {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized()) return null
  if (mainWindow.isFullScreen() || mainWindow.isMaximized()) return null
  const availableWidth = workArea.width - (TERMINAL_STREAM_MARGIN * 2) - TERMINAL_STREAM_GAP
  if (availableWidth < MAIN_WINDOW_SIDECAR_MIN_WIDTH + TERMINAL_STREAM_MIN_WIDTH) return null

  const currentMain = mainWindow.getBounds()
  let mainWidth = Math.min(currentMain.width, availableWidth - TERMINAL_STREAM_MIN_WIDTH)
  mainWidth = Math.max(MAIN_WINDOW_SIDECAR_MIN_WIDTH, mainWidth)
  let terminalWidth = Math.min(desired.width, availableWidth - mainWidth)
  if (terminalWidth < TERMINAL_STREAM_MIN_WIDTH) {
    terminalWidth = TERMINAL_STREAM_MIN_WIDTH
    mainWidth = availableWidth - terminalWidth
  }
  if (mainWidth < MAIN_WINDOW_SIDECAR_MIN_WIDTH) return null

  const maxHeight = workArea.height - (TERMINAL_STREAM_MARGIN * 2)
  const mainHeight = clampNumber(currentMain.height, Math.min(MAIN_WINDOW_SIDECAR_MIN_HEIGHT, maxHeight), maxHeight)
  const terminalHeight = clampNumber(desired.height, Math.min(TERMINAL_STREAM_MIN_HEIGHT, maxHeight), maxHeight)
  const mainX = workArea.x + TERMINAL_STREAM_MARGIN
  const mainY = clampNumber(currentMain.y, workArea.y + TERMINAL_STREAM_MARGIN, workArea.y + workArea.height - TERMINAL_STREAM_MARGIN - mainHeight)
  const terminalX = mainX + mainWidth + TERMINAL_STREAM_GAP
  const terminalY = clampNumber(mainY, workArea.y + TERMINAL_STREAM_MARGIN, workArea.y + workArea.height - TERMINAL_STREAM_MARGIN - terminalHeight)
  const nextMain = roundBounds({ x: mainX, y: mainY, width: mainWidth, height: mainHeight })
  const terminalBounds = roundBounds({ x: terminalX, y: terminalY, width: terminalWidth, height: terminalHeight })

  const changed = ['x', 'y', 'width', 'height'].some(key => Math.abs(nextMain[key] - currentMain[key]) > 2)
  if (changed) {
    try { mainWindow.setBounds(nextMain, false) } catch {}
  }
  return terminalBounds
}

function chooseTerminalStreamBounds(payload = {}, excludeWindow = null, options = {}) {
  const { arrangeSidecar = true } = options
  const display = getDisplayForTerminalWindow(payload)
  const workArea = display.workArea
  const requested = parseTerminalRequestedBounds(payload)
  const desired = {
    width: clampNumber(
      Math.round(requested?.width || TERMINAL_STREAM_DEFAULT_WIDTH),
      Math.min(TERMINAL_STREAM_MIN_WIDTH, workArea.width),
      workArea.width
    ),
    height: clampNumber(
      Math.round(requested?.height || TERMINAL_STREAM_DEFAULT_HEIGHT),
      Math.min(TERMINAL_STREAM_MIN_HEIGHT, workArea.height),
      workArea.height
    ),
  }

  if (Number.isFinite(requested?.x) || Number.isFinite(requested?.y)) {
    return fitBoundsToWorkArea({
      x: requested.x,
      y: requested.y,
      width: desired.width,
      height: desired.height,
    }, workArea)
  }

  const placement = String(payload.placement || 'auto').toLowerCase()
  const placed = placement !== 'auto'
    ? candidateForPlacement(placement, workArea, desired)
    : null
  if (placed) return placed

  const { screen } = require('electron')
  const mainBounds = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()
    && screen.getDisplayMatching(mainWindow.getBounds()).id === display.id
    ? mainWindow.getBounds()
    : null
  const blockers = visibleWindowBlockers(display, excludeWindow)

  const freeCandidates = terminalFreeRegionCandidates(workArea, desired, mainBounds)
  const zeroOverlap = freeCandidates
    .filter(bounds => blockers.every(blocker => rectOverlapArea(bounds, blocker) === 0))
    .sort((a, b) => scoreTerminalCandidate(a, blockers, mainBounds) - scoreTerminalCandidate(b, blockers, mainBounds))
  if (zeroOverlap[0]) return zeroOverlap[0]

  if (arrangeSidecar) {
    const sidecar = maybeArrangeMainAndTerminalSidecar(workArea, desired)
    if (sidecar) return sidecar
  }

  const fallbackCandidates = [
    ...freeCandidates,
    candidateForPlacement('top-right', workArea, desired),
    candidateForPlacement('bottom-right', workArea, desired),
    candidateForPlacement('bottom-left', workArea, desired),
    candidateForPlacement('top-left', workArea, desired),
    candidateForPlacement('right', workArea, desired),
    candidateForPlacement('center', workArea, desired),
  ].filter(Boolean)

  fallbackCandidates.sort((a, b) => scoreTerminalCandidate(a, blockers, mainBounds) - scoreTerminalCandidate(b, blockers, mainBounds))
  return fallbackCandidates[0] || fitBoundsToWorkArea({ width: desired.width, height: desired.height }, workArea)
}

// 通用「安全显示窗口」：focus=false 时用 showInactive 不抢焦点，最小化时先还原。
function showDesktopWindow(win, focusWindow = true) {
  if (!win || win.isDestroyed()) return
  if (focusWindow === false && typeof win.showInactive === 'function') {
    win.showInactive()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
// 保留旧名，terminal stream 继续复用同一套显示逻辑。
const showTerminalStreamWindow = showDesktopWindow

function normalizeTerminalStreamId(value = 'default') {
  return String(value || 'default').replace(/[^a-zA-Z0-9_.:-]+/g, '_').slice(0, 80) || 'default'
}

// 长驻/可继续命令：不冲突时留在原命令窗口继续执行；新命令则关闭旧窗口再开新窗口
function isPersistentCommandWindow(title = '', streamId = '', holdOpen = false) {
  if (holdOpen) return true
  const text = `${title} ${streamId}`.toLowerCase()
  return /(watch|tail\s+-f|npm\s+run\s+dev|vite|http\.server|serve\s|follow|daemon|background|长驻|持续)/.test(text)
}

function createTerminalStreamWindow(payload = {}) {
  const { title = 'Ella Terminal Stream', stream_id = 'default' } = payload
  const cleanTitle = String(title || 'Ella Terminal Stream').slice(0, 120)
  const streamId = normalizeTerminalStreamId(stream_id)
  const url = backendUrl(backendPort, `/terminal-stream?stream_id=${encodeURIComponent(streamId)}`)
  const focusWindow = payload.focus !== false
  const holdOpen = payload.hold_open === true || terminalStreamWindowHoldOpen === true

  if (terminalStreamWindow && !terminalStreamWindow.isDestroyed()) {
    const streamChanged = terminalStreamWindowStreamId !== streamId
    const keepExisting = !streamChanged
      || payload.continue === true
      || isPersistentCommandWindow(terminalStreamWindow.getTitle(), terminalStreamWindowStreamId, holdOpen)
    if (keepExisting) {
      terminalStreamWindow.setTitle(cleanTitle)
      terminalStreamWindowHoldOpen = holdOpen
      if (streamChanged || payload.relayout === true) {
        terminalStreamWindow.setBounds(chooseTerminalStreamBounds(payload, terminalStreamWindow), false)
      }
      if (streamChanged) {
        terminalStreamWindowStreamId = streamId
        terminalStreamWindow.loadURL(url)
      }
      showTerminalStreamWindow(terminalStreamWindow, focusWindow)
      return
    }
    // AI 自行操作的新命令：关闭原命令窗口，按同一避让原则重新打开新命令窗口
    terminalStreamWindow.close()
    terminalStreamWindow = null
    terminalStreamWindowStreamId = null
    terminalStreamWindowHoldOpen = false
  }

  const initialBounds = chooseTerminalStreamBounds(payload, null)
  terminalStreamWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: TERMINAL_STREAM_MIN_WIDTH,
    minHeight: TERMINAL_STREAM_MIN_HEIGHT,
    show: false,
    backgroundColor: '#050505',
    title: cleanTitle,
    icon: getAppIconPath(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })

  terminalStreamWindowStreamId = streamId
  terminalStreamWindowHoldOpen = payload.hold_open === true
  terminalStreamWindow.loadURL(url)
  showTerminalStreamWindow(terminalStreamWindow, focusWindow)
  terminalStreamWindow.on('closed', () => {
    terminalStreamWindow = null
    terminalStreamWindowStreamId = null
    terminalStreamWindowHoldOpen = false
  })
}

terminalStreamBridge.on('open', (payload = {}) => {
  createTerminalStreamWindow(payload)
})

terminalStreamBridge.on('close', (payload = {}) => {
  if (terminalStreamWindow && !terminalStreamWindow.isDestroyed()) {
    const streamId = payload?.stream_id ? normalizeTerminalStreamId(payload.stream_id) : null
    if (streamId && terminalStreamWindowStreamId && streamId !== terminalStreamWindowStreamId) return
    terminalStreamWindow.close()
    terminalStreamWindow = null
    terminalStreamWindowStreamId = null
    terminalStreamWindowHoldOpen = false
  }
})

// ─── 独立文件查看器窗口 ───
// 与命令运行窗口同款比例、显示方法与避让原则：点击对话流里文件/图片链接即在本窗口打开，
// 不抢主窗口布局、不堆叠系统默认程序窗口。
function createFileViewerWindow(payload = {}) {
  const filePath = String(payload.path || '').trim()
  const cleanTitle = String(payload.title || '').slice(0, 120)
  const focusWindow = payload.focus !== false
  const cleanTab = String(payload.tab || '').trim()
  const url = backendUrl(backendPort, `/file-viewer?path=${encodeURIComponent(filePath)}`
    + (cleanTitle ? `&title=${encodeURIComponent(cleanTitle)}` : '')
    + (cleanTab ? `&tab=${encodeURIComponent(cleanTab)}` : ''))
  const windowTitle = cleanTitle ? `Ella · ${cleanTitle}` : 'Ella 文件面板'
  // 与命令执行窗口同款避让：允许在必要时并排压缩主窗口，确保文件面板不遮挡主窗口与其他辅助窗口。
  // 高度与终端窗口保持同一基准（TERMINAL_STREAM_DEFAULT_HEIGHT），避免两个辅助窗口一高一矮
  const viewerPayload = { width: 760, height: TERMINAL_STREAM_DEFAULT_HEIGHT, ...payload, arrangeSidecar: true }
  const arrangeOpts = { arrangeSidecar: true }

  if (fileViewerWindow && !fileViewerWindow.isDestroyed()) {
    fileViewerWindow.setTitle(windowTitle)
    fileViewerWindow.setBounds(chooseTerminalStreamBounds(viewerPayload, fileViewerWindow, arrangeOpts), false)
    fileViewerWindow.loadURL(url)
    showDesktopWindow(fileViewerWindow, focusWindow)
    return
  }

  const initialBounds = chooseTerminalStreamBounds(viewerPayload, null, arrangeOpts)
  fileViewerWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: 420,
    minHeight: 320,
    show: false,
    backgroundColor: '#f5f7f9',
    title: windowTitle,
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'file-viewer-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  fileViewerWindow.loadURL(url)
  showDesktopWindow(fileViewerWindow, focusWindow)
  fileViewerWindow.on('closed', () => { fileViewerWindow = null })
}

function closeFileViewerWindow() {
  if (fileViewerWindow && !fileViewerWindow.isDestroyed()) fileViewerWindow.close()
  fileViewerWindow = null
}

fileViewerBridge.on('open', (payload = {}) => createFileViewerWindow(payload))
fileViewerBridge.on('close', () => closeFileViewerWindow())
// AI 通过 file_panel 工具实时控制已打开的文件面板（打开文件/切 tab/导航浏览器）
fileViewerBridge.on('control', (payload = {}) => {
  const action = String(payload.action || 'open')
  if (action === 'close') { closeFileViewerWindow(); return }
  if (!fileViewerWindow || fileViewerWindow.isDestroyed()) {
    createFileViewerWindow({ path: payload.path, title: payload.title, tab: payload.tab, url: payload.url })
    return
  }
  const script = `(() => { const panel = window.ellaPanel; if (!panel || typeof panel.control !== 'function') return false; try { return panel.control(${JSON.stringify(payload)}) !== false } catch (e) { return String(e) } })()`
  fileViewerWindow.webContents.executeJavaScript(script).catch(() => {})
})
ipcMain.on('file-viewer:open', (_event, payload = {}) => createFileViewerWindow(payload))
ipcMain.on('file-viewer:close', () => closeFileViewerWindow())
ipcMain.handle('file-viewer:pick-file', async () => {
  const { dialog } = require('electron')
  const result = await dialog.showOpenDialog({
    title: '在 Ella 文件面板中打开文件',
    properties: ['openFile'],
  })
  return result.canceled ? null : (result.filePaths[0] || null)
})

// 右侧工具栏 + 加号菜单：一个入口按类型打开对应独立窗口（遵循既有避让体系）
ipcMain.on('ella-rail:open', (_event, payload = {}) => {
  const kind = String(payload?.kind || '')
  if (kind === 'summary') {
    createFileViewerWindow({ tab: 'summary', title: '任务摘要', focus: true })
  } else if (kind === 'files') {
    const tab = ['files', 'browser', 'summary', 'code-changes'].includes(payload?.tab) ? payload.tab : 'files'
    createFileViewerWindow({ tab, title: tab === 'code-changes' ? '代码变更' : '项目与文件', focus: true })
  } else if (kind === 'code-changes') {
    createFileViewerWindow({ tab: 'code-changes', title: '代码变更', focus: true })
  } else if (kind === 'side-chat') {
    createJarvisChatWindow({ focus: true })
  } else if (kind === 'terminal') {
    createTerminalStreamWindow({ title: 'Ella 安全终端', stream_id: 'default', focus: true })
  }
})

// ─── 独立普通对话窗口（无粒子云，与命令窗口同款避让原则）───
function createJarvisChatWindow(payload = {}) {
  const focusWindow = payload.focus !== false
  const url = backendUrl(backendPort, '/jarvis-chat')
  const auxPayload = { width: 520, height: 740, ...payload, arrangeSidecar: true }
  const arrangeOpts = { arrangeSidecar: true }
  if (jarvisChatWindow && !jarvisChatWindow.isDestroyed()) {
    jarvisChatWindow.setTitle('Ella · 独立对话')
    const next = chooseTerminalStreamBounds(auxPayload, jarvisChatWindow, arrangeOpts)
    if (next) {
      const cur = jarvisChatWindow.getBounds()
      if (['x', 'y', 'width', 'height'].some(k => Math.abs(cur[k] - next[k]) > 4)) {
        jarvisChatWindow.setBounds(next, false)
      }
    }
    showDesktopWindow(jarvisChatWindow, focusWindow)
    return
  }
  const initialBounds = chooseTerminalStreamBounds(auxPayload, null, arrangeOpts)
  const win = new BrowserWindow({
    ...initialBounds,
    minWidth: 400,
    minHeight: 480,
    show: false,
    transparent: false,
    backgroundColor: '#f5f7f9',
    title: 'Ella · 独立对话',
    icon: getAppIconPath(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  jarvisChatWindow = win

  let shown = false
  const reveal = () => {
    if (shown) return
    shown = true
    clearTimeout(revealTimer)
    if (!win.isDestroyed()) showDesktopWindow(win, focusWindow)
  }
  const revealTimer = setTimeout(reveal, 400)
  win.once('ready-to-show', reveal)
  win.webContents.on('did-finish-load', reveal)
  win.webContents.on('did-fail-load', reveal)

  win.loadURL(url)
  win.on('closed', () => { if (jarvisChatWindow === win) jarvisChatWindow = null })
}

jarvisChatBridge.on('open', (payload = {}) => createJarvisChatWindow(payload))
jarvisChatBridge.on('close', () => {
  if (jarvisChatWindow && !jarvisChatWindow.isDestroyed()) jarvisChatWindow.close()
  jarvisChatWindow = null
})

ipcMain.on('jarvis-chat:open', () => createJarvisChatWindow({ focus: true }))
ipcMain.on('jarvis-chat:close', () => {
  if (jarvisChatWindow && !jarvisChatWindow.isDestroyed()) jarvisChatWindow.close()
  jarvisChatWindow = null
})
ipcMain.on('jarvis-chat:minimize', () => {
  if (jarvisChatWindow && !jarvisChatWindow.isDestroyed()) jarvisChatWindow.minimize()
})

// ─────────────────────────────────────────────────────────────
// 电脑控制悬浮窗（Codex 式）
//
// 常驻置顶小窗：显示电脑控制连接状态、屏幕预览、当前动作与任务列表，
// 可直接下发自然语言指令，并提供紧急停止。主进程只负责窗口与 IPC，
// 真正的 MCP 调用（observe / act）走后端 HTTP 接口，
// 复用 Ella 已有的 MCP client（mcp__<serverId>__<tool> 别名）。
// ─────────────────────────────────────────────────────────────
const computerControlState = {
  provider: 'OpenSkydive',
  status: '未连接',
  statusState: '',
  action: '',
  tasks: [],
  frame: null,
  frameTime: '',
  serverId: 'openskydive',
}

function sendComputerControlState(patch = {}) {
  Object.assign(computerControlState, patch)
  if (!computerControlWindow || computerControlWindow.isDestroyed()) return
  computerControlWindow.webContents.send('computer-control:state', computerControlState)
}

function sendComputerControlLog(line) {
  if (!computerControlWindow || computerControlWindow.isDestroyed()) return
  computerControlWindow.webContents.send('computer-control:log', String(line || ''))
}

// 调后端接口（后端在同进程内起，backendUrl 指向本机端口）
function callBackend(pathname, body, { timeoutMs = 45000 } = {}) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      try { clearTimeout(timer) } catch (_) {}
      resolve(value)
    }
    const timer = setTimeout(() => finish({ ok: false, error: '后端请求超时' }), timeoutMs)
    try {
      const url = new URL(backendUrl(backendPort, pathname))
      const lib = url.protocol === 'https:' ? https : http
      const payload = body == null ? null : Buffer.from(JSON.stringify(body), 'utf8')
      const req = lib.request({
        method: payload ? 'POST' : 'GET',
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + (url.search || ''),
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': payload.length }
          : {},
        rejectUnauthorized: !isTlsBackend(),
      }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          try { finish(JSON.parse(text)) } catch (_) { finish({ ok: false, error: text.slice(0, 400) || '后端返回异常' }) }
        })
      })
      req.on('error', (e) => finish({ ok: false, error: e.message }))
      if (payload) req.write(payload)
      req.end()
    } catch (e) {
      finish({ ok: false, error: e.message })
    }
  })
}

// ── 电脑控制悬浮窗：迷你态（贴屏幕右上角小胶囊）+ 展开态，带平滑过渡动画 ──
let computerControlMini = false
let computerControlExpandedBounds = null
let computerControlAnim = null
const CC_MINI_W = 148
const CC_MINI_H = 40

function ccWorkArea() {
  try {
    const { screen } = require('electron')
    const display = computerControlWindow && !computerControlWindow.isDestroyed()
      ? screen.getDisplayMatching(computerControlWindow.getBounds())
      : screen.getDisplayMatching(screen.getCursorScreenPoint())
    return display.workArea
  } catch (_) {
    return { x: 0, y: 0, width: 1280, height: 800 }
  }
}

function ccMiniBounds() {
  const area = ccWorkArea()
  return {
    x: Math.round(area.x + area.width - CC_MINI_W - 10),
    y: Math.round(area.y + 10),
    width: CC_MINI_W,
    height: CC_MINI_H,
  }
}

function ccAnimateBounds(target) {
  if (!computerControlWindow || computerControlWindow.isDestroyed()) return
  if (computerControlAnim) { clearInterval(computerControlAnim); computerControlAnim = null }
  const from = computerControlWindow.getBounds()
  const to = {
    x: Math.round(target.x), y: Math.round(target.y),
    width: Math.round(target.width), height: Math.round(target.height),
  }
  const duration = 300
  const startedAt = Date.now()
  try { computerControlWindow.setResizable(false) } catch (_) {}
  computerControlAnim = setInterval(() => {
    if (!computerControlWindow || computerControlWindow.isDestroyed()) {
      clearInterval(computerControlAnim); computerControlAnim = null; return
    }
    const t = Math.min(1, (Date.now() - startedAt) / duration)
    const k = 1 - Math.pow(1 - t, 3) // easeOutCubic
    try {
      computerControlWindow.setBounds({
        x: Math.round(from.x + (to.x - from.x) * k),
        y: Math.round(from.y + (to.y - from.y) * k),
        width: Math.round(from.width + (to.width - from.width) * k),
        height: Math.round(from.height + (to.height - from.height) * k),
      })
    } catch (_) {}
    if (t >= 1) {
      clearInterval(computerControlAnim)
      computerControlAnim = null
      try { computerControlWindow.setResizable(!computerControlMini) } catch (_) {}
    }
  }, 16)
}

function collapseComputerControl() {
  if (!computerControlWindow || computerControlWindow.isDestroyed() || computerControlMini) return
  computerControlExpandedBounds = computerControlWindow.getBounds()
  computerControlMini = true
  try { computerControlWindow.webContents.send('computer-control:mode', 'mini') } catch (_) {}
  ccAnimateBounds(ccMiniBounds())
}

function expandComputerControl() {
  if (!computerControlWindow || computerControlWindow.isDestroyed() || !computerControlMini) return
  computerControlMini = false
  try { computerControlWindow.webContents.send('computer-control:mode', 'expanded') } catch (_) {}
  const saved = computerControlExpandedBounds
  const target = saved && saved.width >= 240 && saved.height >= 120
    ? saved
    : (() => {
        const area = ccWorkArea()
        return { x: Math.round(area.x + area.width - 340), y: Math.round(area.y + 60), width: 320, height: 500 }
      })()
  ccAnimateBounds(target)
}

function createComputerControlWindow() {
  if (computerControlWindow && !computerControlWindow.isDestroyed()) {
    if (computerControlMini) expandComputerControl()
    if (computerControlWindow.isMinimized()) computerControlWindow.restore()
    computerControlWindow.show()
    computerControlWindow.focus()
    sendComputerControlState({})
    return
  }
  computerControlMini = false
  computerControlExpandedBounds = null

  // 悬浮窗出现在主窗口右侧，留出边距
  let x = null
  let y = null
  try {
    const { screen } = require('electron')
    const display = screen.getDisplayMatching(screen.getCursorScreenPoint())
    const area = display.workArea
    x = Math.round(area.x + area.width - 340)
    y = Math.round(area.y + 60)
  } catch (_) {}

  computerControlWindow = new BrowserWindow({
    ...(x != null ? { x, y } : {}),
    width: 320,
    height: 500,
    minWidth: 240,
    minHeight: 120,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: true,
    title: 'Ella · 电脑控制',
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'computer-control-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })

  try { computerControlWindow.setAlwaysOnTop(true, 'floating') } catch (_) {}
  computerControlWindow.loadURL(
    backendUrl(backendPort, `/src/ui/computer-control/index.html?lang=${encodeURIComponent(getNativeUiLanguage())}`)
  )

  computerControlWindow.webContents.once('did-finish-load', () => {
    sendComputerControlState({})
  })

  // 展开态下记住用户拖动/缩放后的位置与尺寸，迷你化后再展开回到原处
  const rememberExpandedBounds = () => {
    if (!computerControlWindow || computerControlWindow.isDestroyed() || computerControlMini) return
    try { computerControlExpandedBounds = computerControlWindow.getBounds() } catch (_) {}
  }
  computerControlWindow.on('move', rememberExpandedBounds)
  computerControlWindow.on('resize', rememberExpandedBounds)
  computerControlWindow.on('closed', () => {
    if (computerControlAnim) { clearInterval(computerControlAnim); computerControlAnim = null }
    computerControlMini = false
    computerControlWindow = null
  })
}

function createControlOverlayWindow() {
  if (controlOverlayWindow && !controlOverlayWindow.isDestroyed()) return controlOverlayWindow
  const { screen } = require('electron')
  // 覆盖所有显示器：取所有 display 的 workArea 并集
  let minX = 0, minY = 0, maxX = 0, maxY = 0
  try {
    const displays = screen.getAllDisplays()
    minX = Math.min(...displays.map(d => d.bounds.x))
    minY = Math.min(...displays.map(d => d.bounds.y))
    maxX = Math.max(...displays.map(d => d.bounds.x + d.bounds.width))
    maxY = Math.max(...displays.map(d => d.bounds.y + d.bounds.height))
  } catch (_) {
    const d = screen.getPrimaryDisplay()
    maxX = d.bounds.width; maxY = d.bounds.height
  }
  controlOverlayWindow = new BrowserWindow({
    x: minX, y: minY, width: maxX - minX, height: maxY - minY,
    frame: false, transparent: true, alwaysOnTop: true,
    skipTaskbar: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    focusable: false,                 // 不抢焦点，人工操作不受影响
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'control-overlay-preload.cjs'),
      contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  controlOverlayWindow.setIgnoreMouseEvents(true, { forward: false })  // 鼠标穿透
  // 最高置顶层级
  try { controlOverlayWindow.setAlwaysOnTop(true, 'screen-saver') } catch (_) {}
  controlOverlayWindow.loadURL(
    backendUrl(backendPort, `/src/ui/control-overlay/index.html?lang=${encodeURIComponent(getNativeUiLanguage())}`)
  )
  controlOverlayWindow.on('closed', () => { controlOverlayWindow = null })
  return controlOverlayWindow
}

const overlayReasons = new Set()

function showControlOverlay(reason = 'manual') {
  overlayReasons.add(reason)
  const w = createControlOverlayWindow()
  if (!w || w.isDestroyed()) return
  try { w.setIgnoreMouseEvents(true, { forward: false }) } catch (_) {}
  w.show()
  try { w.webContents.send('control-overlay:show') } catch (_) {}
}

function hideControlOverlay(reason = 'manual', force = false) {
  if (force) overlayReasons.clear()
  else overlayReasons.delete(reason)
  if (!force && overlayReasons.size > 0) return
  if (!controlOverlayWindow || controlOverlayWindow.isDestroyed()) return
  try { controlOverlayWindow.webContents.send('control-overlay:hide') } catch (_) {}
  setTimeout(() => {
    if (controlOverlayWindow && !controlOverlayWindow.isDestroyed()) controlOverlayWindow.hide()
  }, 450)  // 等淡出动画
}

// AI 直接调用内置 computer_control 或 OpenSkydive MCP 时，不走 HUD 的 manual 路径。
// 轮询后端的轻量 activity（不截图），让紫色光幕 + 顶部提示条同样出现。
const CC_ACTIVITY_POLL_MS = 700
let ccActivityTimer = null
let ccActivityInFlight = false
let ccActivityActive = false
let ccActivityBusyByUs = false
let ccActivityPrevStatus = null

async function pollComputerControlActivity() {
  if (ccActivityInFlight) return
  ccActivityInFlight = true
  try {
    const r = await callBackend('/computer-control/activity', null, { timeoutMs: 2500 })
    const active = !!(r && r.ok && r.active)
    if (active === ccActivityActive) return
    ccActivityActive = active
    if (active) {
      showControlOverlay('activity')
      // 悬浮窗还在时同步忙碌灯（绿色呼吸 + 自动迷你化）；已被手动指令置为 busy 时不抢归属。
      if (computerControlWindow && !computerControlWindow.isDestroyed() && computerControlState.statusState !== 'busy') {
        ccActivityBusyByUs = true
        ccActivityPrevStatus = { status: computerControlState.status, statusState: computerControlState.statusState }
        sendComputerControlState({ statusState: 'busy', status: '执行中' })
      }
    } else {
      hideControlOverlay('activity')
      if (ccActivityBusyByUs) {
        ccActivityBusyByUs = false
        if (computerControlState.statusState === 'busy') {
          sendComputerControlState({
            statusState: ccActivityPrevStatus?.statusState || 'connected',
            status: ccActivityPrevStatus?.status || '已连接',
          })
        }
        ccActivityPrevStatus = null
      }
    }
  } catch (_) {
    // 后端暂不可达/正在退出：不弹错误，下一轮继续。
  } finally {
    ccActivityInFlight = false
  }
}

function startComputerControlActivityWatch() {
  if (ccActivityTimer) return
  pollComputerControlActivity()
  ccActivityTimer = setInterval(pollComputerControlActivity, CC_ACTIVITY_POLL_MS)
}

function stopComputerControlActivityWatch() {
  if (ccActivityTimer) { clearInterval(ccActivityTimer); ccActivityTimer = null }
}

function createVirtualCursorWindow() {
  if (virtualCursorWindow && !virtualCursorWindow.isDestroyed()) return virtualCursorWindow
  const { screen } = require('electron')
  let minX = 0, minY = 0, maxX = 0, maxY = 0
  try {
    const displays = screen.getAllDisplays()
    minX = Math.min(...displays.map(d => d.bounds.x))
    minY = Math.min(...displays.map(d => d.bounds.y))
    maxX = Math.max(...displays.map(d => d.bounds.x + d.bounds.width))
    maxY = Math.max(...displays.map(d => d.bounds.y + d.bounds.height))
  } catch (_) {
    const d = screen.getPrimaryDisplay()
    maxX = d.bounds.width; maxY = d.bounds.height
  }
  virtualCursorWindow = new BrowserWindow({
    x: minX, y: minY, width: maxX - minX, height: maxY - minY,
    frame: false, transparent: true, alwaysOnTop: true,
    skipTaskbar: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'virtual-cursor-preload.cjs'),
      contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  virtualCursorWindow.setIgnoreMouseEvents(true, { forward: false })
  try { virtualCursorWindow.setAlwaysOnTop(true, 'screen-saver') } catch (_) {}
  virtualCursorWindow.loadURL(
    backendUrl(backendPort, `/src/ui/virtual-cursor/index.html?ox=${minX}&oy=${minY}&lang=${encodeURIComponent(getNativeUiLanguage())}`)
  )
  virtualCursorWindow.on('closed', () => { virtualCursorWindow = null })
  return virtualCursorWindow
}

function showVirtualCursorWindow(list) {
  const w = createVirtualCursorWindow()
  if (!w || w.isDestroyed()) return
  if (virtualCursorHideTimer) { clearTimeout(virtualCursorHideTimer); virtualCursorHideTimer = null }
  try { w.setIgnoreMouseEvents(true, { forward: false }) } catch (_) {}
  // 与电脑控制覆盖层同为 screen-saver 最高层，并置顶到最前，确保虚拟鼠标永不被覆盖
  try { w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop() } catch (_) {}
  w.show()
  try { w.webContents.send('virtual-cursor:update', list) } catch (_) {}
}

function hideVirtualCursorWindow(delay = 450) {
  if (!virtualCursorWindow || virtualCursorWindow.isDestroyed()) return
  try { virtualCursorWindow.webContents.send('virtual-cursor:update', []) } catch (_) {}
  if (virtualCursorHideTimer) clearTimeout(virtualCursorHideTimer)
  virtualCursorHideTimer = setTimeout(() => {
    if (virtualCursorWindow && !virtualCursorWindow.isDestroyed()) virtualCursorWindow.hide()
  }, delay)
}

virtualCursorBridge.on('cursor', (list) => {
  if (!Array.isArray(list) || list.length === 0) return hideVirtualCursorWindow()
  showVirtualCursorWindow(list)
})
virtualCursorBridge.on('hide', () => hideVirtualCursorWindow(0))


function autoResizeComputerControlWindow() {
  if (!computerControlWindow || computerControlWindow.isDestroyed() || computerControlMini) return
  computerControlWindow.webContents.executeJavaScript(`
    (() => {
      const h = document.getElementById('hud');
      if (!h) return null;
      return { w: h.offsetWidth, h: h.offsetHeight };
    })()
  `).then((size) => {
    if (!size || !computerControlWindow || computerControlWindow.isDestroyed() || computerControlMini) return
    computerControlWindow.setSize(Math.max(200, size.w), Math.max(90, size.h))
  }).catch(() => {})
}

ipcMain.on('computer-control:mini', () => collapseComputerControl())
ipcMain.on('computer-control:expand', () => expandComputerControl())

ipcMain.on('computer-control:ready', () => {
  sendComputerControlState({})
  // 首次打开就探一下服务状态，让状态灯立刻反映真实情况
  callBackend('/computer-control/status', null, { timeoutMs: 8000 }).then((r) => {
    if (r && r.ok) {
      sendComputerControlState({
        status: r.status || '已连接',
        statusState: r.statusState || 'connected',
        provider: r.provider || computerControlState.provider,
        mode: r.mode || '',
        supported: r.supported !== false,
        tasks: Array.isArray(r.tasks) ? r.tasks : computerControlState.tasks,
      })
    } else {
      sendComputerControlState({
        status: (r && r.error) ? '未连接' : '未连接',
        statusState: 'error',
      })
    }
  }).catch(() => {})
})

ipcMain.on('computer-control:observe', async () => {
  showControlOverlay()
  sendComputerControlLog('正在抓取屏幕…')
  const r = await callBackend('/computer-control/observe', null, { timeoutMs: 30000 })
  if (!r || !r.ok) {
    const hint = (r && r.error) || '抓取屏幕失败'
    sendComputerControlLog(hint)
    // 状态灯保持连接态（服务是在线的），只把失败原因写进日志区，
    // 避免把一长串错误文案塞进紧凑的状态栏。
    sendComputerControlState({ statusState: 'error', status: '抓取失败（详见日志）' })
    return
  }
  sendComputerControlState({
    frame: r.frame || null,
    mime: r.mime || '',
    frameTime: r.frameTime || '',
    statusState: 'connected',
    status: r.backend === 'builtin' ? '已连接（内置执行器）' : '已连接',
  })
  sendComputerControlLog(r.backend === 'builtin' ? '屏幕已更新（内置执行器）' : '屏幕已更新')
})

ipcMain.on('computer-control:action', async (_e, payload = {}) => {
  const action = String(payload.action || '').trim()
  if (!action) return
  try {
    const r = await callBackend('/computer-control/action', payload, { timeoutMs: 15000 })
    if (r && r.ok) {
      sendComputerControlLog('已执行：' + action)
    } else {
      sendComputerControlLog('动作失败：' + ((r && r.error) || action))
    }
  } catch (e) {
    sendComputerControlLog('动作失败：' + (e?.message || String(e)))
  }
})

ipcMain.on('computer-control:send', async (_e, payload = {}) => {
  const text = String(payload.text || '').trim()
  if (!text) return
  showControlOverlay()
  ccActivityBusyByUs = false
  ccActivityPrevStatus = null
  sendComputerControlLog(text)
  sendComputerControlState({ statusState: 'busy', status: '执行中' })
  const r = await callBackend('/computer-control/act', { text }, { timeoutMs: 120000 })
  if (!r || !r.ok) {
    sendComputerControlLog((r && r.error) || '执行失败')
    sendComputerControlState({ statusState: 'error', status: '执行失败' })
    return
  }
  sendComputerControlState({
    statusState: 'connected',
    status: '已连接',
    tasks: Array.isArray(r.tasks) ? r.tasks : computerControlState.tasks,
    action: r.action || '',
    frame: r.frame || computerControlState.frame,
    frameTime: r.frameTime || computerControlState.frameTime,
  })
  sendComputerControlLog((r && r.message) || '完成')
})

ipcMain.on('computer-control:stop', async () => {
  hideControlOverlay('manual', true)
  ccActivityBusyByUs = false
  ccActivityPrevStatus = null
  sendComputerControlLog('已请求停止')
  const r = await callBackend('/computer-control/stop', null, { timeoutMs: 15000 })
  sendComputerControlState({ statusState: '', status: (r && r.ok) ? '已停止' : '停止失败' })
})

ipcMain.on('computer-control:close', () => {
  hideControlOverlay('manual', true)
  if (computerControlWindow && !computerControlWindow.isDestroyed()) computerControlWindow.close()
  computerControlWindow = null
})

ipcMain.on('control-overlay:emergency-stop', () => {
  // 等同于悬浮窗 stop：abort 后端请求 + 隐藏覆盖层
  callBackend('/computer-control/stop', null, { timeoutMs: 15000 }).catch(() => {})
  hideControlOverlay('manual', true)
  sendComputerControlState({ statusState: '', status: '已紧急停止' })
})

let lastEscAt = 0
function registerEmergencyEsc() {
  try {
    globalShortcut.register('Escape', () => {
      // 仅当覆盖层正在显示时才响应，避免平时误触发
      if (!controlOverlayWindow || controlOverlayWindow.isDestroyed() || !controlOverlayWindow.isVisible()) return
      const now = Date.now()
      if (now - lastEscAt < 500) {
        lastEscAt = 0
        // 双击 Esc → 紧急停止
        callBackend('/computer-control/stop', null, { timeoutMs: 15000 }).catch(() => {})
        hideControlOverlay('manual', true)
        sendComputerControlState({ statusState: '', status: '已紧急停止' })
      } else {
        lastEscAt = now
      }
    })
  } catch (e) { console.warn('[overlay] register Escape failed:', e?.message || e) }
}

ipcMain.on('computer-control:request-resize', () => autoResizeComputerControlWindow())

// 主页按钮：打开电脑控制悬浮窗
ipcMain.on('computer-control:open', () => createComputerControlWindow())

// 电脑控制：确保 OpenSkydive 服务在跑（已就绪则直接返回，否则尝试拉起并等待健康检查通过）
async function ensureOpenSkydiveService() {
  const port = Number(process.env.OPENSKYDIVE_PORT) || 18790
  const probe = async () => {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 1200)
      const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: ctrl.signal })
      clearTimeout(timer)
      return r.ok
    } catch { return false }
  }
  if (await probe()) return true
  // 内置 OpenSkydive：打包后位于 resources/openskydive，开发模式位于 vendor/openskydive
  const nodePath = require('node:path')
  const nodeFs = require('node:fs')
  const resourceBase = app.isPackaged ? process.resourcesPath : nodePath.join(app.getAppPath(), 'vendor')
  const bundleDirs = [nodePath.join(resourceBase, 'openskydive'), nodePath.join(resourceBase, 'vendor', 'openskydive')]
  const cliCandidates = []
  for (const dir of bundleDirs) {
    const cli = nodePath.join(dir, 'bin', 'openskydive.js')
    if (nodeFs.existsSync(cli)) cliCandidates.push(cli)
  }
  let spawned = false
  for (const cli of cliCandidates) {
    try {
      const root = nodePath.dirname(nodePath.dirname(cli))
      const helper = [nodePath.join(resourceBase, 'openskydive-native.exe'), nodePath.join(root, 'openskydive-native.exe'), nodePath.join(root, 'native-win', 'target', 'release', 'openskydive-native.exe')]
        .find(p => { try { return nodeFs.existsSync(p) } catch { return false } }) || ''
      const child = require('node:child_process').spawn(process.execPath, [cli, 'serve', '--port', String(port)], {
        detached: true, stdio: 'ignore', windowsHide: true,
        cwd: root,
        env: {
          ...process.env,
          ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
          OPENSKYDIVE_PORT: String(port),
          ...(helper ? { OPENSKYDIVE_NATIVE_APP: helper } : {}),
        },
      })
      child.on('error', () => {})
      child.unref()
      spawned = true
      break
    } catch {}
  }
  // 兼容系统里另行安装的 openskydive 命令（PATH）
  if (!spawned) {
    try {
      const child = require('node:child_process').spawn('openskydive', ['serve', '--port', String(port)], {
        detached: true, stdio: 'ignore', windowsHide: true,
        env: { ...process.env, OPENSKYDIVE_PORT: String(port) },
      })
      child.on('error', () => {})
      child.unref()
      spawned = true
    } catch {}
  }
  if (!spawned) return false
  for (let i = 0; i < 40; i += 1) {
    await new Promise(r => setTimeout(r, 500))
    if (await probe()) return true
  }
  return false
}

// 工作空间：选择文件夹作为任务工作目录
ipcMain.handle('workspace:pick-folder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    title: '选择工作空间文件夹',
  })
  if (result.canceled || !result.filePaths || !result.filePaths.length) return { canceled: true }
  return { canceled: false, path: result.filePaths[0] }
})

function createWakeProbeWindow() {
  if (wakeProbeWindow && !wakeProbeWindow.isDestroyed()) return
  wakeProbeWindow = new BrowserWindow({
    width: 220,
    height: 120,
    show: false,           // 始终隐藏:它只是"耳朵"
    skipTaskbar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'wake-probe-preload.cjs'),
      autoplayPolicy: 'no-user-gesture-required', // 隐藏窗口无用户手势也能启动 AudioContext
      backgroundThrottling: false,                // 后台不降频,保证常开采集不被节流
    },
  })

  wakeProbeWindow.webContents.session.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permission === 'media')
  })
  wakeProbeWindow.webContents.session.setPermissionCheckHandler((wc, permission) => permission === 'media')

  wakeProbeWindow.loadFile(path.join(__dirname, 'wake-probe.html'))
  wakeProbeWindow.on('closed', () => { wakeProbeWindow = null })
}

ipcMain.on('wake:pcm', (_e, buffer) => {
  if (!buffer) return
  wakeWord.feedPcm(buffer) // 原样转发 ArrayBuffer 给 KWS 子进程
})

ipcMain.on('wake:status', (_e, info) => {
  console.log('[wake-probe] 耳朵状态:', info?.status, info?.detail || '')
})

// ─── 语音唤醒第二步:独立置顶悬浮球窗口 ───
// 命中「Ella」→ 主窗口渲染层(voice-wake.js)开会话 + 经下列 IPC 驱动这个纯视觉球窗:
// 入场动画 → 镜像球状态 → 10s 无话退场。球窗没有麦克风,真正的开麦/识别/对话仍在主窗口跑。
// 透明/无边框/置顶/不抢焦点;首次唤醒时懒建,之后 hide 不销毁(下次唤醒即时入场)。
// backgroundThrottling:false 让隐藏时也能立刻起动画(与主窗口同理)。
function createVoiceOrbWindow() {
  if (voiceOrbWindow && !voiceOrbWindow.isDestroyed()) return
  // 跟随主窗口所在显示器（主窗口不可见时取鼠标所在屏幕），多屏下球不会跑到主显示器。
  const { workArea } = getDisplayForTerminalWindow()
  const W = Math.min(640, workArea.width - 16), H = 380, topMargin = 8 // 球 264px(较初版翻倍) + 球下两行识别文字
  voiceOrbWindow = new BrowserWindow({
    width: W,
    height: H,
    x: workArea.x + Math.round((workArea.width - W) / 2), // 屏幕正上方居中
    y: workArea.y + topMargin,
    show: false,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    focusable: false, // 纯视觉,绝不抢占前台应用的焦点
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'voice-orb-preload.cjs'),
      backgroundThrottling: false,
    },
  })
  // 复用 brain-ui 的静态路由(/src/ui/brain-ui/*),voice-orb.html 的 import './voice-core.js' 才能解析
  voiceOrbWindow.loadURL(backendUrl(backendPort, '/src/ui/brain-ui/voice-orb.html'))
  voiceOrbWindow.on('closed', () => { voiceOrbWindow = null })
}

function sendToOrb(channel, payload) {
  if (!voiceOrbWindow || voiceOrbWindow.isDestroyed()) return
  voiceOrbWindow.webContents.send(channel, payload)
}

// 主窗口渲染层 → 主进程:入场(显示球窗,不抢焦点)/ 状态镜像 / 退场
ipcMain.on('wake:orb-enter', () => {
  createVoiceOrbWindow()
  const show = () => {
    if (!voiceOrbWindow || voiceOrbWindow.isDestroyed()) return
    voiceOrbWindow.showInactive() // 显示但不获焦,不打扰用户当前应用
    sendToOrb('orb:enter')
  }
  // 首次创建需等页面加载完再下发命令;已加载则立即
  if (voiceOrbWindow.webContents.isLoading()) {
    voiceOrbWindow.webContents.once('did-finish-load', show)
  } else {
    show()
  }
})

ipcMain.on('wake:orb-frame', (_e, payload) => { sendToOrb('orb:frame', payload) })

ipcMain.on('wake:orb-text', (_e, payload) => { sendToOrb('orb:text', payload) })

ipcMain.on('wake:orb-exit', () => { sendToOrb('orb:exit') })

// 球窗:退场动画播完 → 真正隐藏(保活,下次唤醒复用)
ipcMain.on('wake:orb-exit-done', () => {
  if (voiceOrbWindow && !voiceOrbWindow.isDestroyed()) voiceOrbWindow.hide()
})

function setupGithubUpdateChecker() {
  if (IS_PORTABLE) {
    console.log(`[updater] skipped in portable mode, data dir: ${USER_DIR}`)
    sendUpdaterStatus({ stage: 'portable', portable: true })
    return
  }
  if (IS_DEV) {
    sendUpdaterStatus({ stage: 'dev' })
    return
  }
  // 非强制更新：启动后延迟检查一次 GitHub 最新 Release 版本号，
  // 只推送状态给设置页，不自动下载、不打断用户操作。
  setTimeout(() => {
    checkGithubUpdateAndNotify().catch(err => {
      console.warn('[updater] initial GitHub check failed', err?.message || err)
    })
  }, 6000).unref?.()
}

async function checkGithubUpdateAndNotify() {
  sendUpdaterStatus({ stage: 'checking' })
  const result = await githubUpdater.checkGithubUpdate({ currentVersion: app.getVersion() })
  sendUpdaterStatus({
    stage: result.updateAvailable ? 'available' : 'up-to-date',
    version: result.latestVersion,
    currentVersion: result.currentVersion,
    releaseUrl: result.releaseUrl,
    assetName: result.assetName,
    publishedAt: result.publishedAt,
  })
  return result
}

function requireMainWindowSender(event) {
  return browserEmbedSenderGuard.requireTrustedSender(event)
}
ipcMain.handle('browser-embed:update', (event, options) => (
  browserEmbedHost.update(requireMainWindowSender(event), options)
))
ipcMain.handle('browser-embed:hide', event => (
  browserEmbedHost.hide(requireMainWindowSender(event))
))
ipcMain.handle('browser-embed:get-state', event => (
  browserEmbedHost.getState(requireMainWindowSender(event))
))

ipcMain.handle('app:get-version', () => app.getVersion())
ipcMain.handle('voice:open-microphone-settings', async (event) => {
  browserEmbedSenderGuard.requireTrustedSender(event)
  // 固定系统设置地址，不接受渲染进程传入任意 URL。
  const url = process.platform === 'darwin'
    ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
    : process.platform === 'win32' ? 'ms-settings:privacy-microphone' : null
  if (!url) return { opened: false }
  await shell.openExternal(url)
  return { opened: true }
})
ipcMain.handle('ui:set-language', (_event, locale) => ({ locale: setNativeUiLanguage(locale) }))
ipcMain.handle('startup:get-progress', () => cloneStartupProgressState())
ipcMain.handle('window:is-full-screen', (event) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender)
  return Boolean(targetWindow && !targetWindow.isDestroyed() && targetWindow.isFullScreen())
})
ipcMain.handle('window:set-title-bar-theme', (event, theme) => {
  if (!IS_WIN) return false
  const targetWindow = BrowserWindow.fromWebContents(event.sender)
  if (!targetWindow || targetWindow.isDestroyed()) return false
  const normalizedTheme = typeof theme === 'string' ? theme.trim().toLowerCase() : 'midnight'
  targetWindow.setTitleBarOverlay(windowsTitleBarOverlay(normalizedTheme))
  return true
})

ipcMain.handle('system-screenshot:get-latest', async (_event, options = {}) => {
  const maxAgeMs = Number(options?.maxAgeMs || 15 * 60 * 1000)
  const preferClipboard = options?.preferClipboard !== false

  if (preferClipboard) {
    try {
      const image = clipboard.readImage()
      if (image && !image.isEmpty()) {
        const png = image.toPNG()
        if (png?.length) {
          return {
            ok: true,
            source: 'clipboard',
            filename: `system-screenshot-${Date.now()}.png`,
            mime: 'image/png',
            byteLength: png.length,
            dataUrl: `data:image/png;base64,${png.toString('base64')}`,
          }
        }
      }
    } catch (err) {
      console.warn('[system-screenshot] clipboard read failed:', err?.message || err)
    }
  }

  try {
    const latest = findLatestSystemScreenshotFile({ maxAgeMs })
    if (latest?.path) {
      return {
        ok: true,
        source: 'system-cache',
        path: latest.path,
        filename: path.basename(latest.path),
        mime: imageMimeForPath(latest.path),
        byteLength: latest.size,
        mtimeMs: latest.mtimeMs,
        dataUrl: fileImageToDataUrl(latest.path),
      }
    }
  } catch (err) {
    console.warn('[system-screenshot] cache scan failed:', err?.message || err)
  }

  return { ok: false, error: 'no_recent_system_screenshot' }
})

ipcMain.handle('updater:check-for-updates', async () => {
  if (IS_PORTABLE) {
    sendUpdaterStatus({ stage: 'portable', portable: true })
    return { ok: false, skipped: true, reason: 'portable' }
  }
  if (IS_DEV) {
    sendUpdaterStatus({ stage: 'dev' })
    return { ok: false, skipped: true, reason: 'dev' }
  }
  try {
    return await checkGithubUpdateAndNotify()
  } catch (error) {
    const message = error?.message || String(error || 'Update check failed')
    console.warn('[updater] GitHub check failed', message)
    sendUpdaterStatus({ stage: 'error', message })
    return { ok: false, message }
  }
})

ipcMain.handle('updater:open-release-page', async (_event, releaseUrl) => {
  try {
    return await githubUpdater.openReleasePage(releaseUrl)
  } catch (error) {
    const message = error?.message || String(error || 'Open release page failed')
    sendUpdaterStatus({ stage: 'error', message })
    return { ok: false, message }
  }
})

// 兼容旧渲染层调用：非强制更新模式下统一改为打开 GitHub 发布页，不自动安装
ipcMain.handle('updater:start-download', async (_event, releaseUrl) => (
  githubUpdater.openReleasePage(releaseUrl)
))
ipcMain.handle('updater:quit-and-install', async (_event, releaseUrl) => (
  githubUpdater.openReleasePage(releaseUrl)
))

app.on('second-instance', () => {
  showMainWindow().catch(() => {})
})

app.on('activate', () => {
  if (IS_MAC) showMainWindow().catch(() => {})
})

app.on('window-all-closed', () => {
  // 主窗口关闭后保持后台运行（Focus Banner 等桌面功能继续工作）
  // 只有托盘菜单「退出」才真正退出
})

let browserShutdownBeforeQuit = null
let browserShutdownComplete = false
app.on('before-quit', (event) => {
  app.isQuiting = true
  stopComputerControlActivityWatch()
  try { globalShortcut.unregisterAll() } catch (_) {}
  try { virtualCursorWindow?.destroy() } catch (_) {}
  if (browserShutdownComplete) {
    browserEmbedHost.destroyAll()
    return
  }
  const shutdowns = [
    globalThis.shutdownEllaMcpClients,
  ].filter(shutdown => typeof shutdown === 'function')
  if (shutdowns.length === 0) {
    browserShutdownComplete = true
    browserEmbedHost.destroyAll()
    return
  }
  if (shutdowns.length === 0) {
    browserShutdownComplete = true
    return
  }
  event.preventDefault()
  if (browserShutdownBeforeQuit) return
  // The backend runs in this process. Wait for MCP/Chrome cleanup, with a hard
  // upper bound so a broken browser connection cannot trap the quit loop.
  let browserShutdownTimer
  browserShutdownBeforeQuit = Promise.race([
    Promise.allSettled(shutdowns.map(shutdown => Promise.resolve().then(() => shutdown()))),
    new Promise(resolve => { browserShutdownTimer = setTimeout(resolve, 45_000) }),
  ]).finally(() => {
    clearTimeout(browserShutdownTimer)
    browserShutdownComplete = true
    app.quit() // second before-quit observes browserShutdownComplete and proceeds
  })
})

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  await createWindow({ loadStartup: true })

  try {
    emitStartupProgress({ id: 'port', status: 'running', message: '正在准备本地端口' })
    backendPort = await findFreePort(
      3721,
      isLanAccessConfigured() ? '0.0.0.0' : '127.0.0.1',
    )
    emitStartupProgress({ id: 'port', status: 'done', detail: `本地端口 ${backendPort} 已准备` })

    // 覆盖层获得焦点时也能收到键盘事件：全局监听双击 Esc 紧急停止
    registerEmergencyEsc()

    emitStartupProgress({ id: 'core', status: 'running', message: '正在启动本地核心' })
    await bootstrapBackend(backendPort)
    emitStartupProgress({ id: 'core', status: 'done', message: '本地核心已启动' })

    emitStartupProgress({ id: 'api', status: 'running', detail: '等待 activation-status', message: '正在确认本地 API 就绪' })
    await waitForBackend(backendPort)
    emitStartupProgress({ id: 'api', status: 'done', detail: `本地 API 已监听 ${backendPort}`, message: '本地 API 已启动' })
    // AI 在聊天里直接调用 computer_control / OpenSkydive 时，也能显示电脑控制覆盖层。
    startComputerControlActivityWatch()
    // 电脑控制：只有用户在「设置 → 电脑控制」开启了 OpenSkydive 原生执行器才尝试拉起它；
    // 默认关闭，直接使用 Ella 内置键鼠执行器（不额外占资源、不额外消耗模型额度）。
    callBackend('/settings', null, { timeoutMs: 8000 }).then((settings) => {
      if (settings && settings.computerControl && settings.computerControl.useOpenSkydive === true) {
        return ensureOpenSkydiveService().then((ok) => {
          console.log(ok ? '[openskydive] 服务就绪' : '[openskydive] 服务未就绪（可在设置中关闭 OpenSkydive，改用内置键鼠执行器）')
        })
      }
      console.log('[openskydive] 未开启（默认使用内置键鼠执行器）')
      return null
    }).catch(() => {})
  } catch (err) {
    console.error(`[main] Backend startup failed on port ${backendPort || 'unknown'}`, err?.stack || err?.message || err)
    emitStartupProgress({ id: 'core', status: 'error', error: true, message: `启动失败: ${err.message}` })
    dialog.showErrorBox('Startup failed', `Unable to start the Ella backend:\n${err.message}`)
    app.quit()
    return
  }

  try {
    await replaceStartupWithMainApp()
  } catch (err) {
    console.error('[main] Failed to load Ella UI', err?.stack || err?.message || err)
    emitStartupProgress({ id: 'interface', status: 'error', error: true, message: `进入界面失败: ${err.message}` })
    dialog.showErrorBox('Startup failed', `Unable to load the Ella interface:\n${err.message}`)
    app.quit()
    return
  }
  setupTray()
  setupGithubUpdateChecker()

  // 语音唤醒:初始化主进程 KWS 引擎,成功则开启隐藏"耳朵"窗口常驻监听。
  // 失败(如缺模型/原生模块)不影响 app 其余功能 —— initWakeWord 内部已吞错。
  try {
    const wakeReady = wakeWord.initWakeWord({ codeRoot: CODE_ROOT, logDir: LOG_DIR })
    if (wakeReady) {
      // 命中"Ella"→ ① 开发板灯 0.6s 内闪三次后灭(灯离线则静默忽略);
      //              ② 通知主窗口渲染层启动唤醒会话(开麦+悬浮球入场+10s 监听,见 voice-wake.js)。
      wakeWord.setOnHit(() => {
        devLight.blink()
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wake:hit')
      })
      createWakeProbeWindow()
      createVoiceOrbWindow() // 预建悬浮球窗(隐藏),首次唤醒即时入场
      console.log('[main] 语音唤醒已启用,隐藏耳朵窗口已开启')
    } else {
      console.warn('[main] 语音唤醒未启用(引擎初始化失败,见 wake-word.log)')
    }
  } catch (err) {
    console.error('[main] 语音唤醒启动异常(忽略):', err?.message || err)
  }
  // 不再注册任何系统级 globalShortcut；F11 / F12 / Ctrl+R 已由 mainWindow
  // 的 before-input-event 处理（见 createWindow），只在窗口获焦时生效，
  // 不会劫持浏览器/IDE 等其他应用的同键操作。
})
