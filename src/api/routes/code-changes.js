import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { jsonResponse } from '../utils.js'

const execFileAsync = promisify(execFile)
const MAX_FILES = 120
const MAX_DIFF_LINES = 400
const MAX_DIFF_CHARS = 240_000

function runGit(args, cwd) {
  return execFileAsync('git', args, {
    cwd,
    timeout: 8000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
  }).then(r => r.stdout).catch(() => null)
}

function truncateDiff(diff) {
  if (!diff) return ''
  const lines = diff.split('\n')
  let out = lines.slice(0, MAX_DIFF_LINES).join('\n')
  if (out.length > MAX_DIFF_CHARS) out = out.slice(0, MAX_DIFF_CHARS)
  if (lines.length > MAX_DIFF_LINES || out.length < diff.length) out += '\n… (diff 已截断)'
  return out
}

function countDiffStats(diff) {
  let additions = 0
  let deletions = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions += 1
    else if (line.startsWith('-') && !line.startsWith('---')) deletions += 1
  }
  return { additions, deletions }
}

async function collectCodeChanges(workspaceDir) {
  const root = await runGit(['rev-parse', '--show-toplevel'], workspaceDir)
  if (!root) {
    return {
      ok: true,
      isGitRepo: false,
      workspace: workspaceDir,
      repoRoot: null,
      branch: null,
      files: [],
      summary: { files: 0, additions: 0, deletions: 0 },
    }
  }
  const repoRoot = root.trim()
  const branch = (await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot) || '').trim() || null
  const status = await runGit(['status', '--porcelain=v1', '-uall', '--no-renames'], repoRoot)
  const entries = []
  for (const line of (status || '').split('\n')) {
    if (line.length < 4) continue
    const code = line.slice(0, 2)
    const relPath = line.slice(3).trim()
    if (!relPath) continue
    let statusLabel = 'M'
    if (code.includes('D')) statusLabel = 'D'
    else if (code.includes('A') || code === '??') statusLabel = 'A'
    else if (code.includes('R')) statusLabel = 'R'
    else if (code.includes('M')) statusLabel = 'M'
    const staged = code[0] !== ' ' && code[0] !== '?'
    const unstaged = code[1] !== ' ' && code[1] !== '?'
    entries.push({ path: relPath, status: statusLabel, staged, unstaged, untracked: code === '??' })
    if (entries.length >= MAX_FILES) break
  }

  const files = []
  for (const entry of entries) {
    const abs = path.resolve(repoRoot, entry.path)
    let diff = ''
    if (entry.untracked) {
      try {
        const stat = fs.statSync(abs)
        if (stat.isFile() && stat.size <= 512 * 1024) {
          const content = fs.readFileSync(abs, 'utf8')
          diff = truncateDiff(content.split('\n').map(l => `+${l}`).join('\n'))
        } else {
          diff = '… (新增二进制或超大文件，未展开内容)'
        }
      } catch {
        diff = '… (文件不可读)'
      }
    } else {
      const chunks = []
      if (entry.staged) {
        const d = await runGit(['diff', '--cached', '--no-color', '--no-ext-diff', '--', entry.path], repoRoot)
        if (d) chunks.push(d)
      }
      if (entry.unstaged) {
        const d = await runGit(['diff', '--no-color', '--no-ext-diff', '--', entry.path], repoRoot)
        if (d) chunks.push(d)
      }
      diff = truncateDiff(chunks.join(''))
    }
    const { additions, deletions } = countDiffStats(diff)
    files.push({ ...entry, diff, additions, deletions })
  }

  return {
    ok: true,
    isGitRepo: true,
    workspace: workspaceDir,
    repoRoot,
    branch,
    files,
    summary: {
      files: files.length,
      additions: files.reduce((n, f) => n + f.additions, 0),
      deletions: files.reduce((n, f) => n + f.deletions, 0),
    },
  }
}

export async function handleCodeChangesRoutes(req, res, url) {
  if (req.method !== 'GET' || url.pathname !== '/api/code-changes') return false
  try {
    let workspaceDir = ''
    const requested = (url.searchParams.get('workspace') || '').trim()
    if (requested && path.isAbsolute(requested) && fs.existsSync(requested)) {
      workspaceDir = requested
    } else {
      try {
        const { getEffectiveWorkspaceCwd } = await import('../../workspaces.js')
        workspaceDir = String(getEffectiveWorkspaceCwd() || '').trim()
      } catch {}
    }
    let result = null
    const candidates = []
    if (workspaceDir) candidates.push(workspaceDir)
    if (!requested && process.cwd() !== workspaceDir) candidates.push(process.cwd())
    for (const dir of candidates) {
      result = await collectCodeChanges(dir)
      if (result.isGitRepo) break
    }
    jsonResponse(res, 200, result || { ok: true, isGitRepo: false, workspace: process.cwd(), files: [], summary: { files: 0, additions: 0, deletions: 0 } })
  } catch (err) {
    jsonResponse(res, 500, { ok: false, error: err.message, files: [] })
  }
  return true
}
