// 内置 OpenSkydive（MIT 开源电脑控制执行器）：源码随 Ella 打包在 vendor/openskydive，
// 安装后位于 resources/openskydive，配套 Windows 原生 helper 位于同级 resources/openskydive-native.exe。
// 由「设置 → 电脑控制 → 使用 OpenSkydive 原生执行器」开关控制（默认关闭）。
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { getConfig } from '../db.js'
import { paths } from '../paths.js'

export const OPENSKYDRIVE_SERVER_ID = 'openskydive'
export const OPENSKYDRIVE_PORT = Number(process.env.OPENSKYDIVE_PORT) || 18790
export const USE_OPENSKYDRIVE_CONFIG_KEY = 'computer_control_use_openskydive'

export function isOpenSkydiveEnabled() {
  try { return getConfig(USE_OPENSKYDRIVE_CONFIG_KEY) === 'true' } catch { return false }
}

function bundleCandidates() {
  const dirs = []
  if (process.env.ELLA_OPENSKYDIVE_DIR) dirs.push(path.resolve(process.env.ELLA_OPENSKYDIVE_DIR))
  // 打包后（extraResources 复制到 resources/openskydive）：resourcesDir 是 app.asar，真实资源在它旁边
  if (process.resourcesPath) dirs.push(path.join(process.resourcesPath, 'openskydive'))
  if (/[\\/]app\.asar$/i.test(paths.resourcesDir)) {
    const realResources = path.dirname(paths.resourcesDir)
    dirs.push(path.join(realResources, 'openskydive'))
    dirs.push(path.join(realResources, 'app.asar.unpacked', 'openskydive'))
  }
  // 开发模式（resourcesDir 为仓库根）
  dirs.push(path.join(paths.resourcesDir, 'openskydive'))
  dirs.push(path.join(paths.resourcesDir, 'vendor', 'openskydive'))
  dirs.push(path.resolve(process.cwd(), 'vendor', 'openskydive'))
  return [...new Set(dirs)]
}

export function resolveOpenSkydiveBundle() {
  for (const root of bundleCandidates()) {
    const cli = path.join(root, 'bin', 'openskydive.js')
    if (!fs.existsSync(cli)) continue
    const helperCandidates = [
      process.env.ELLA_OPENSKYDIVE_NATIVE,
      path.join(root, 'openskydive-native.exe'),
      path.join(path.dirname(root), 'openskydive-native.exe'),
      path.join(root, 'native-win', 'target', 'release', 'openskydive-native.exe'),
    ].filter(Boolean)
    const helper = helperCandidates.find((p) => { try { return fs.existsSync(p) } catch { return false } }) || ''
    return { root, cli, helper }
  }
  return null
}

function runtimeCommand() {
  const command = process.env.ELLA_MCP_NODE_PATH || process.execPath
  const electronRuntime = command === process.execPath && Boolean(process.versions.electron)
  return { command, electronRuntime }
}

function baseEnv(bundle) {
  const { electronRuntime } = runtimeCommand()
  return {
    ...(electronRuntime ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    OPENSKYDIVE_PORT: String(OPENSKYDRIVE_PORT),
    ...(bundle?.helper ? { OPENSKYDIVE_NATIVE_APP: bundle.helper } : {}),
  }
}

// 作为内置 MCP server 注入（stdio：openskydive mcp，转发到本地服务 127.0.0.1:18790）。
export function createBuiltInOpenSkydiveServer() {
  const bundle = resolveOpenSkydiveBundle()
  if (!bundle) return null
  const { command } = runtimeCommand()
  return {
    id: OPENSKYDRIVE_SERVER_ID,
    name: 'OpenSkydive 电脑控制',
    enabled: true,
    transport: 'stdio',
    command,
    args: [bundle.cli, 'mcp'],
    cwd: bundle.root,
    env: baseEnv(bundle),
    allowedTools: ['observe', 'act'],
    allowAutonomousReadOnly: false,
    timeoutMs: 180000,
  }
}

export function isOpenSkydiveServerEntry(server) {
  if (!server) return false
  const id = String(server.id || '').toLowerCase()
  const name = String(server.name || '').toLowerCase()
  const command = String(server.command || '').toLowerCase()
  const args = Array.isArray(server.args) ? server.args.join(' ').toLowerCase() : ''
  return id === 'openskydive' || /openskydive/i.test(name) || /openskydive/i.test(command) || /openskydive/i.test(args)
}

async function probeService() {
  try {
    const r = await fetch(`http://127.0.0.1:${OPENSKYDRIVE_PORT}/health`, { signal: AbortSignal.timeout(1200) })
    return r.ok
  } catch { return false }
}

// 启动本地 OpenSkydive 服务（serve --port 18790）；已在运行则直接返回。
export async function ensureOpenSkydiveService({ timeoutMs = 22000 } = {}) {
  const bundle = resolveOpenSkydiveBundle()
  if (!bundle) return { ok: false, error: 'OpenSkydive 未内置（缺少 vendor/openskydive）' }
  if (await probeService()) return { ok: true, already: true }
  const { command } = runtimeCommand()
  try {
    const child = spawn(command, [bundle.cli, 'serve', '--port', String(OPENSKYDRIVE_PORT)], {
      cwd: bundle.root,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, ...baseEnv(bundle) },
    })
    child.on('error', () => {})
    child.unref()
  } catch (error) {
    return { ok: false, error: error?.message || String(error) }
  }
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 350))
    if (await probeService()) return { ok: true }
  }
  return { ok: false, error: 'OpenSkydive 服务启动超时' }
}
