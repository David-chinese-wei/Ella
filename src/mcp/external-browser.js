// 外部浏览器控制（Google Chrome / Microsoft Edge via CDP）
// ---------------------------------------------------------------------------
// 与内置 WebContentsView 不冲突：用独立的调试端口与 Ella 专用 profile 启动
// 本机 Chrome / Edge，并把 chrome-devtools-mcp 工具链接到这个 CDP endpoint。
// 也可连接用户已经手动开启调试端口的浏览器（配置 port 即可）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { paths } from '../paths.js'

const SETTINGS_FILE = path.join(paths.userDir, 'browser-skill.json')
const DEFAULT_PORTS = { chrome: 9222, edge: 9223 }

function candidateBinaries(kind) {
  const home = os.homedir()
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
  if (process.platform === 'win32') {
    return kind === 'edge'
      ? [
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ]
      : [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        ]
  }
  if (process.platform === 'darwin') {
    return kind === 'edge'
      ? ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  }
  return kind === 'edge'
    ? ['microsoft-edge-stable', 'microsoft-edge', 'msedge', '/opt/microsoft/msedge/microsoft-edge']
    : ['google-chrome-stable', 'google-chrome', 'chromium-browser', 'chromium', '/opt/google/chrome/chrome']
}

export function findExternalBrowserBinary(kind = 'chrome', env = process.env) {
  const key = kind === 'edge' ? 'ELLA_EDGE_PATH' : 'ELLA_CHROME_PATH'
  const saved = (() => { try { return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) } catch { return {} } })()
  const explicit = env[key] || saved[key === 'ELLA_EDGE_PATH' ? 'edgePath' : 'chromePath']
  const list = [explicit, ...candidateBinaries(kind)].filter(Boolean)
  for (const bin of list) {
    if (path.isAbsolute(bin)) {
      try { fs.accessSync(bin, fs.constants.X_OK); return bin } catch { continue }
    } else {
      // PATH 查找（Linux/macOS）
      for (const dir of String(env.PATH || '').split(path.delimiter).filter(Boolean)) {
        const p = path.join(dir, bin)
        try { fs.accessSync(p, fs.constants.X_OK); return p } catch {}
      }
    }
  }
  return null
}

export function externalBrowserSettings(env = process.env) {
  let saved = {}
  try { saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) } catch {}
  const kind = String(env.ELLA_BROWSER_BACKEND || saved.backend || 'embedded').toLowerCase()
  return {
    backend: kind,
    chromePath: env.ELLA_CHROME_PATH || saved.chromePath || '',
    edgePath: env.ELLA_EDGE_PATH || saved.edgePath || '',
    chromePort: Number(env.ELLA_CHROME_PORT || saved.chromePort || DEFAULT_PORTS.chrome),
    edgePort: Number(env.ELLA_EDGE_PORT || saved.edgePort || DEFAULT_PORTS.edge),
  }
}

async function probeCdp(port, timeoutMs = 1200) {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctrl.signal })
    clearTimeout(timer)
    if (!r.ok) return null
    const info = await r.json()
    return info?.webSocketDebuggerUrl ? info : null
  } catch { return null }
}

const launching = new Map()

/** 确保外部 Chrome / Edge 的 CDP endpoint 可用，返回 http://127.0.0.1:<port> */
export async function ensureExternalBrowserEndpoint(kind = 'chrome', options = {}) {
  const key = kind === 'edge' ? 'edge' : 'chrome'
  const settings = externalBrowserSettings()
  const port = Number(options.port || (key === 'edge' ? settings.edgePort : settings.chromePort)) || DEFAULT_PORTS[key]
  const already = await probeCdp(port)
  if (already) return `http://127.0.0.1:${port}`

  if (launching.has(key)) return await launching.get(key)
  const job = (async () => {
    const binary = findExternalBrowserBinary(key)
    if (!binary) {
      throw new Error(`未找到本机 ${key === 'edge' ? 'Microsoft Edge' : 'Google Chrome'}，请在设置里填写可执行文件路径`)
    }
    const profileDir = options.profileDir || path.join(os.homedir(), '.config', 'ella', 'external-browser', key)
    fs.mkdirSync(profileDir, { recursive: true })
    const args = [
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      ...(process.platform === 'linux' && (process.getuid?.() === 0 || options.noSandbox)
        ? ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
        : []),
      'about:blank',
    ]
    const child = spawn(binary, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      env: { ...process.env },
    })
    child.on('error', () => {})
    child.unref()
    for (let i = 0; i < 30; i += 1) {
      await new Promise(r => setTimeout(r, 400))
      if (await probeCdp(port)) return `http://127.0.0.1:${port}`
    }
    throw new Error(`${key === 'edge' ? 'Edge' : 'Chrome'} 已启动但 CDP 端口 ${port} 未就绪，请检查是否被其他进程占用`)
  })().finally(() => launching.delete(key))
  launching.set(key, job)
  return await job
}

export async function externalBrowserStatus(kind = 'chrome') {
  const key = kind === 'edge' ? 'edge' : 'chrome'
  const settings = externalBrowserSettings()
  const port = key === 'edge' ? settings.edgePort : settings.chromePort
  const binary = findExternalBrowserBinary(key)
  const cdp = await probeCdp(port, 600)
  return {
    kind: key,
    binary,
    port,
    running: !!cdp,
    endpoint: cdp ? `http://127.0.0.1:${port}` : null,
    browser: cdp?.Browser || null,
    profileDir: path.join(os.homedir(), '.config', 'ella', 'external-browser', key),
  }
}
