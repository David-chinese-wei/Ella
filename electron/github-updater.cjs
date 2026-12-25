'use strict'

/**
 * 非强制性 GitHub 更新检查。
 *
 * 只通过 GitHub Releases API 读取最新正式版 tag，与本地版本做纯版本号比较；
 * 不自动下载、不自动安装、不弹强制窗口，由用户自行在设置页点击「前往下载」。
 * 公开仓库 API 无需令牌，避免任何凭据进入客户端产物。
 */

const https = require('node:https')
const { app, shell } = require('electron')

const REPO = Object.freeze({ owner: 'David-chinese-wei', repo: 'Ella' })
const API_BASE = 'https://api.github.com'
const LATEST_RELEASE_URL = `${API_BASE}/repos/${REPO.owner}/${REPO.repo}/releases/latest`
const RELEASES_LIST_URL = `${API_BASE}/repos/${REPO.owner}/${REPO.repo}/releases?per_page=20`
const RELEASES_PAGE_URL = `https://github.com/${REPO.owner}/${REPO.repo}/releases/latest`
const REQUEST_TIMEOUT_MS = 8000

function normalizeVersion(raw) {
  const cleaned = String(raw ?? '').trim().replace(/^v/i, '')
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/)
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    suffix: match[4] ? match[4].toLowerCase() : '',
  }
}

/** 返回 1（a 新）、0（相同）、-1（a 旧），非法版本号返回 null */
function compareVersions(a, b) {
  const va = a && typeof a === 'object' ? a : normalizeVersion(a)
  const vb = b && typeof b === 'object' ? b : normalizeVersion(b)
  if (!va || !vb) return null
  for (const key of ['major', 'minor', 'patch']) {
    if (va[key] !== vb[key]) return va[key] > vb[key] ? 1 : -1
  }
  if (va.suffix === vb.suffix) return 0
  if (!va.suffix) return 1
  if (!vb.suffix) return -1
  return va.suffix > vb.suffix ? 1 : -1
}

function summarizeApiError(text) {
  let message = String(text || '').trim()
  try {
    const parsed = JSON.parse(message)
    if (parsed && typeof parsed.message === 'string') message = parsed.message
  } catch {}
  return message.slice(0, 180) || 'empty response'
}

function fetchJson(url, { headers = {}, timeoutMs = REQUEST_TIMEOUT_MS, redirects = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let request
    try {
      request = https.get(url, {
        headers: {
          'User-Agent': 'Ella-Updater/1',
          'Accept': 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...headers,
        },
        timeout: timeoutMs,
      }, response => {
        const status = response.statusCode || 0
        if (status >= 300 && status < 400 && response.headers.location && redirects < 3) {
          response.resume()
          resolve(fetchJson(response.headers.location, { headers, timeoutMs, redirects: redirects + 1 }))
          return
        }
        const chunks = []
        response.on('data', chunk => chunks.push(chunk))
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (status < 200 || status >= 300) {
            reject(new Error(`GitHub API ${status}: ${summarizeApiError(text)}`))
            return
          }
          try {
            resolve(JSON.parse(text))
          } catch {
            reject(new Error('GitHub API 返回内容不是合法 JSON'))
          }
        })
        response.on('error', reject)
      })
    } catch (error) {
      reject(error)
      return
    }
    request.on('timeout', () => request.destroy(new Error('GitHub 更新检查超时')))
    request.on('error', reject)
  })
}

function pickReleaseAsset(release, platform = process.platform, arch = process.arch) {
  const assets = Array.isArray(release?.assets) ? release.assets : []
  const safe = assets.filter(asset => asset && typeof asset.name === 'string'
    && !/内置key|keyed/i.test(asset.name))
  const byExt = ext => safe.find(asset => asset.name.toLowerCase().endsWith(ext))
  if (platform === 'win32') return byExt('.exe') || null
  if (platform === 'darwin') {
    return safe.find(asset => new RegExp(`-mac-${arch}\\.zip$`, 'i').test(asset.name))
      || safe.find(asset => new RegExp(`macos-${arch}\\.zip$`, 'i').test(asset.name))
      || byExt('.zip')
      || byExt('.dmg')
      || null
  }
  if (platform === 'linux') return byExt('.appimage') || null
  return null
}

async function checkGithubUpdate({
  currentVersion,
  timeoutMs = REQUEST_TIMEOUT_MS,
  request = fetchJson,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const current = String(currentVersion || (app && typeof app.getVersion === 'function' ? app.getVersion() : '0.0.0'))
  let release
  try {
    release = await request(LATEST_RELEASE_URL, { timeoutMs })
  } catch (error) {
    // 仓库暂无正式版（仅预发布）时 /latest 返回 404，回退读取发布列表。
    if (!/GitHub API 404/.test(error?.message || '')) throw error
    const list = await request(RELEASES_LIST_URL, { timeoutMs })
    release = Array.isArray(list) ? list.find(item => item && !item.draft) : null
  }
  if (!release || !release.tag_name) throw new Error('GitHub 上暂无可用版本')
  const parsedLatest = normalizeVersion(release.tag_name)
  if (!parsedLatest) throw new Error(`无法解析 GitHub 版本号：${release.tag_name}`)
  const comparison = compareVersions(parsedLatest, current)
  if (comparison === null) throw new Error(`无法解析本地版本号：${current}`)
  const asset = pickReleaseAsset(release, platform, arch)
  return {
    ok: true,
    source: 'github',
    currentVersion: current,
    latestVersion: release.tag_name.replace(/^v/i, ''),
    tagName: release.tag_name,
    updateAvailable: comparison > 0,
    releaseUrl: release.html_url || RELEASES_PAGE_URL,
    releaseNotes: typeof release.body === 'string' ? release.body.slice(0, 2000) : '',
    publishedAt: release.published_at || '',
    prerelease: Boolean(release.prerelease),
    assetName: asset?.name || '',
    assetUrl: asset?.browser_download_url || '',
  }
}

async function openReleasePage(releaseUrl) {
  const target = typeof releaseUrl === 'string' && /^https:\/\/github\.com\/David-chinese-wei\/Ella\/releases\//.test(releaseUrl)
    ? releaseUrl
    : RELEASES_PAGE_URL
  await shell.openExternal(target)
  return { ok: true, url: target }
}

module.exports = {
  REPO,
  LATEST_RELEASE_URL,
  RELEASES_PAGE_URL,
  normalizeVersion,
  compareVersions,
  pickReleaseAsset,
  checkGithubUpdate,
  openReleasePage,
}
