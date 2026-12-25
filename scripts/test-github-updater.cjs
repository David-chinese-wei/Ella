#!/usr/bin/env node

'use strict'

const assert = require('node:assert/strict')
const {
  REPO,
  LATEST_RELEASE_URL,
  RELEASES_PAGE_URL,
  normalizeVersion,
  compareVersions,
  pickReleaseAsset,
  checkGithubUpdate,
} = require('../electron/github-updater.cjs')

assert.deepEqual(REPO, { owner: 'David-chinese-wei', repo: 'Ella' })
assert.equal(LATEST_RELEASE_URL, 'https://api.github.com/repos/David-chinese-wei/Ella/releases/latest')
assert.equal(RELEASES_PAGE_URL, 'https://github.com/David-chinese-wei/Ella/releases/latest')

assert.deepEqual(normalizeVersion('v1.0.00'), { major: 1, minor: 0, patch: 0, suffix: '' })
assert.deepEqual(normalizeVersion('1.0.0'), { major: 1, minor: 0, patch: 0, suffix: '' })
assert.deepEqual(normalizeVersion('v1.2.3-beta.1'), { major: 1, minor: 2, patch: 3, suffix: 'beta.1' })
assert.equal(normalizeVersion('not-a-version'), null)

// 1.0.00 与 1.0.0 等价，不能误报更新
assert.equal(compareVersions('v1.0.00', '1.0.0'), 0)
assert.equal(compareVersions('v1.0.01', '1.0.0'), 1)
assert.equal(compareVersions('v1.0.00', '1.0.01'), -1)
assert.equal(compareVersions('v2.0.0', '1.9.9'), 1)
assert.equal(compareVersions('1.0.0', '1.0.0-beta.1'), 1)
assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.1'), 1)
assert.equal(compareVersions('bad', '1.0.0'), null)

const release = {
  tag_name: 'v1.0.01',
  html_url: 'https://github.com/David-chinese-wei/Ella/releases/tag/v1.0.01',
  published_at: '2026-12-26T00:00:00Z',
  body: '修复若干问题',
  prerelease: false,
  assets: [
    { name: 'Ella-Setup-1.0.01.exe', browser_download_url: 'https://example.invalid/Ella-Setup-1.0.01.exe' },
    { name: 'Ella-1.0.01-linux-x64.AppImage', browser_download_url: 'https://example.invalid/Ella-1.0.01-linux-x64.AppImage' },
    { name: 'Ella-1.0.01-mac-arm64.zip', browser_download_url: 'https://example.invalid/Ella-1.0.01-mac-arm64.zip' },
    { name: 'Ella-1.0.01-mac-x64.zip', browser_download_url: 'https://example.invalid/Ella-1.0.01-mac-x64.zip' },
    { name: 'Ella-1.0.01-Windows内置Key版.exe', browser_download_url: 'https://example.invalid/keyed.exe' },
  ],
}

assert.equal(pickReleaseAsset(release, 'win32', 'x64').name, 'Ella-Setup-1.0.01.exe')
assert.equal(pickReleaseAsset(release, 'linux', 'x64').name, 'Ella-1.0.01-linux-x64.AppImage')
assert.equal(pickReleaseAsset(release, 'darwin', 'arm64').name, 'Ella-1.0.01-mac-arm64.zip')
assert.equal(pickReleaseAsset(release, 'darwin', 'x64').name, 'Ella-1.0.01-mac-x64.zip')

;(async () => {
  const newer = await checkGithubUpdate({
    currentVersion: '1.0.0',
    request: async () => release,
    platform: 'win32',
    arch: 'x64',
  })
  assert.equal(newer.ok, true)
  assert.equal(newer.updateAvailable, true)
  assert.equal(newer.latestVersion, '1.0.01')
  assert.equal(newer.assetName, 'Ella-Setup-1.0.01.exe')
  assert.equal(newer.releaseUrl, release.html_url)

  const latest = await checkGithubUpdate({
    currentVersion: '1.0.0',
    request: async () => ({ ...release, tag_name: 'v1.0.00' }),
  })
  assert.equal(latest.updateAvailable, false)

  const invalid = await checkGithubUpdate({
    currentVersion: '1.0.0',
    request: async () => ({ ...release, tag_name: 'latest' }),
  }).then(() => null, err => err)
  assert.match(invalid?.message || '', /无法解析 GitHub 版本号/)

  // 404 回退到 releases 列表
  const fallback = await checkGithubUpdate({
    currentVersion: '1.0.0',
    request: async (url) => {
      if (url.includes('/releases/latest')) throw new Error('GitHub API 404: Not Found')
      return [release]
    },
  })
  assert.equal(fallback.updateAvailable, true)

  console.log('GitHub updater tests passed')
})().catch(err => {
  console.error(err)
  process.exitCode = 1
})
