// POST /open-local-file —— 打开本地文件（仅限项目沙盒根目录内的普通文件）
// 安全：只接受沙盒根目录内的路径（含符号链接解析后的真实路径校验），拒绝越界/目录/设备文件。
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { jsonResponse, isPathInside, readJsonBody } from '../utils.js'
import { paths } from '../../paths.js'
import { getActiveWorkspace } from '../../workspaces.js'

const MAX_BODY_BYTES = 8 * 1024
const MAX_VIEWER_TEXT_BYTES = 8 * 1024 * 1024
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/i
const TEXT_EXT_RE = /\.(md|markdown|mdown|mkd|mdx|txt|json|jsonl|ya?ml|toml|xml|html?|css|scss|less|js|mjs|cjs|ts|tsx|jsx|py|java|c|cc|cpp|h|hpp|cs|go|rs|rb|php|swift|kt|kts|sql|sh|bash|ps1|bat|cmd|vue|svelte|csv|log|ini|conf|env|gitignore|dockerfile)$/i

function resolveAllowedRoots() {
  // AI 工具写文件的落点不止 sandbox/：data/（用户数据）、sandbox/、项目根（music/ 等）
  // 以及当前激活工作空间的目录都可能。文件查看器与卡片「打开」必须能访问这些文件，
  // 同时仍拒绝 /etc 等越界路径。
  let workspaceCwd = ''
  try { workspaceCwd = String(getActiveWorkspace()?.cwd || '').trim() } catch {}
  const roots = [
    paths.sandboxDir,
    paths.userDir,
    paths.resourcesDir,
    workspaceCwd,
  ].filter(Boolean).map(p => path.resolve(p))
  return [...new Set(roots)]
}

// 校验并返回允许的目录范围内的真实文件路径；不合法返回 { error, status }
export function resolveSandboxFile(rawPath) {
  const roots = resolveAllowedRoots()
  const defaultRoot = roots[0]
  if (typeof rawPath !== 'string' || !rawPath.trim()) return { status: 400, error: '缺少 path' }
  let input = rawPath.trim()
  if (input.includes('\0')) return { status: 400, error: '非法路径' }
  if (/^file:\/\//i.test(input)) {
    try { input = fileURLToPath(input) } catch { return { status: 400, error: '无效的 file:// 路径' } }
  }
  // URL 编码的本地路径（如 /media 路径）先解码再校验
  if (/%[0-9a-f]{2}/i.test(input) && !fs.existsSync(input)) {
    try { input = decodeURIComponent(input) } catch {}
  }
  const candidate = path.isAbsolute(input) ? path.resolve(input) : path.resolve(defaultRoot, input)
  // 必须在任一允许根内（解析后路径 + realpath 双重校验）
  if (!roots.some(root => isPathInside(root, candidate))) {
    return { status: 403, error: '路径超出允许的目录范围' }
  }
  let realTarget
  try {
    realTarget = fs.realpathSync(candidate)
  } catch {
    return { status: 404, error: '文件不存在' }
  }
  let realRoots
  try { realRoots = roots.map(root => fs.realpathSync(root)) } catch { realRoots = roots }
  if (!realRoots.some(root => isPathInside(root, realTarget))) {
    return { status: 403, error: '路径超出允许的目录范围' }
  }
  let stat
  try { stat = fs.statSync(realTarget) } catch { return { status: 404, error: '文件不存在' } }
  if (!stat.isFile()) return { status: 400, error: '只能打开普通文件' }
  return { file: realTarget, root: defaultRoot }
}

function openWithSystem(filePath) {
  let cmd, args
  if (process.platform === 'win32') { cmd = 'explorer.exe'; args = [filePath] }
  else if (process.platform === 'darwin') { cmd = 'open'; args = [filePath] }
  else { cmd = 'xdg-open'; args = [filePath] }
  return new Promise((resolve) => {
    let settled = false
    const done = (result) => { if (!settled) { settled = true; resolve(result) } }
    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
      child.on('error', (err) => done({ ok: false, error: err.message || '无法调用系统打开程序' }))
      // xdg-open / open 在无桌面环境下会很快以非 0 退出；explorer.exe 常返回 1 但实际已打开
      child.on('exit', (code) => {
        if (process.platform !== 'win32' && code) done({ ok: false, error: `系统打开程序退出码 ${code}` })
        else done({ ok: true })
      })
      child.unref()
      setTimeout(() => done({ ok: true }), 800)
    } catch (err) {
      done({ ok: false, error: err.message || '打开失败' })
    }
  })
}

function resolveViewerDirectory(rawPath = '') {
  let input = String(rawPath || '').trim()
  if (!input) {
    try { input = String(getActiveWorkspace()?.cwd || '').trim() } catch {}
  }
  if (!input) input = paths.sandboxDir
  const roots = resolveAllowedRoots()
  const candidate = path.isAbsolute(input) ? path.resolve(input) : path.resolve(roots[0], input)
  if (!roots.some(root => isPathInside(root, candidate))) return { status: 403, error: '路径超出允许的目录范围' }
  let realTarget
  try { realTarget = fs.realpathSync(candidate) } catch { return { status: 404, error: '目录不存在' } }
  let realRoots
  try { realRoots = roots.map(root => fs.realpathSync(root)) } catch { realRoots = roots }
  if (!realRoots.some(root => isPathInside(root, realTarget))) return { status: 403, error: '路径超出允许的目录范围' }
  let stat
  try { stat = fs.statSync(realTarget) } catch { return { status: 404, error: '目录不存在' } }
  if (!stat.isDirectory()) return { status: 400, error: '不是目录' }
  return { dir: realTarget }
}

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.avif': 'image/avif',
}

export async function handleOpenLocalFileRoutes(req, res, url) {
  // GET /file-viewer/tree?path=... —— 文件面板右侧目录树（默认当前工作空间）
  if (req.method === 'GET' && url.pathname === '/file-viewer/tree') {
    res.setHeader('Cache-Control', 'no-store')
    const checked = resolveViewerDirectory(url.searchParams.get('path') || '')
    if (checked.error) { jsonResponse(res, checked.status, { ok: false, error: checked.error }); return true }
    let entries = []
    try {
      entries = fs.readdirSync(checked.dir, { withFileTypes: true })
        .filter(item => !item.name.startsWith('.'))
        .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : (a.isDirectory() ? -1 : 1)))
        .map(item => ({
          name: item.name,
          type: item.isDirectory() ? 'dir' : 'file',
          ext: item.isDirectory() ? '' : path.extname(item.name).toLowerCase(),
          path: path.join(checked.dir, item.name),
          size: item.isDirectory() ? 0 : (() => { try { return fs.statSync(path.join(checked.dir, item.name)).size } catch { return 0 } })(),
        }))
    } catch {}
    jsonResponse(res, 200, { ok: true, path: checked.dir, entries })
    return true
  }

  // POST /file-viewer/new-file —— 文件面板「+ → 新建文件」：在当前工作空间内创建空文件并打开
  if (req.method === 'POST' && url.pathname === '/file-viewer/new-file') {
    const body = await readJsonBody(req)
    const rawName = String(body?.name || '').trim()
    if (!rawName || /[\\/]/.test(rawName) || rawName === '.' || rawName === '..') {
      jsonResponse(res, 400, { ok: false, error: '请输入不含路径分隔符的文件名' })
      return true
    }
    const root = resolveViewerDirectory('')
    if (root.error) { jsonResponse(res, root.status, { ok: false, error: root.error }); return true }
    const target = path.resolve(root.dir, rawName)
    if (!isPathInside(root.dir, target)) {
      jsonResponse(res, 403, { ok: false, error: '路径超出当前工作空间' })
      return true
    }
    if (fs.existsSync(target)) {
      jsonResponse(res, 409, { ok: false, error: '同名文件已存在' })
      return true
    }
    try {
      fs.writeFileSync(target, '', 'utf8')
      jsonResponse(res, 200, { ok: true, name: rawName, path: target, cwd: root.dir })
    } catch (err) {
      jsonResponse(res, 500, { ok: false, error: err?.message || '创建失败' })
    }
    return true
  }

  // GET /file-viewer/content?path=... —— 独立文件查看器窗口的受控内容接口
  if (req.method === 'GET' && url.pathname === '/file-viewer/content') {
    res.setHeader('Cache-Control', 'no-store')
    let input = String(url.searchParams.get('path') || '')
    const mediaMatch = input.match(/^\/media\/chat\/([^/?#]+)$/)
    if (mediaMatch) input = path.join(paths.sandboxChatUploadsDir, path.basename(mediaMatch[1]))
    const checked = resolveSandboxFile(input)
    if (checked.error) { jsonResponse(res, checked.status, { ok: false, error: checked.error }); return true }
    const filePath = checked.file
    const name = path.basename(filePath)
    const ext = path.extname(filePath).toLowerCase()
    let stat
    try { stat = fs.statSync(filePath) } catch { jsonResponse(res, 404, { ok: false, error: '文件不存在' }); return true }
    const mime = IMAGE_MIME_BY_EXT[ext] || 'application/octet-stream'
    if (IMAGE_MIME_BY_EXT[ext] && url.searchParams.get('meta') !== '1') {
      res.setHeader('Content-Type', mime)
      res.setHeader('Content-Length', String(stat.size))
      fs.createReadStream(filePath).pipe(res)
      return true
    }
    if (TEXT_EXT_RE.test(name) && stat.size <= MAX_VIEWER_TEXT_BYTES) {
      let text = ''
      try { text = fs.readFileSync(filePath, 'utf8') } catch { text = '' }
      jsonResponse(res, 200, { ok: true, name, path: filePath, size: stat.size, mime, kind: 'text', text })
      return true
    }
    jsonResponse(res, 200, {
      ok: true, name, path: filePath, size: stat.size, mime,
      kind: IMAGE_MIME_BY_EXT[ext] ? 'image' : (stat.size > MAX_VIEWER_TEXT_BYTES ? 'too_large' : 'binary'),
    })
    return true
  }
  if (url.pathname !== '/open-local-file') return false
  if (req.method !== 'POST') { jsonResponse(res, 405, { ok: false, error: 'method not allowed' }); return true }
  res.setHeader('Cache-Control', 'no-store')
  try {
    const body = await readJsonBody(req, { maxBytes: MAX_BODY_BYTES })
    const checked = resolveSandboxFile(body?.path)
    if (checked.error) { jsonResponse(res, checked.status, { ok: false, error: checked.error }); return true }
    const opened = await openWithSystem(checked.file)
    if (!opened.ok) { jsonResponse(res, 500, { ok: false, error: opened.error || '打开失败' }); return true }
    jsonResponse(res, 200, { ok: true, path: checked.file })
  } catch (err) {
    const status = err?.statusCode === 413 ? 413 : 400
    jsonResponse(res, status, { ok: false, error: status === 413 ? '请求体过大' : '无效的请求' })
  }
  return true
}
