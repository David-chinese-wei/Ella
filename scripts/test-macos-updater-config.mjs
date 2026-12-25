#!/usr/bin/env node

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  assertMacUpdaterConfig,
  assertMacUpdaterConfigFile,
  createMacUpdaterConfig,
  updaterConfigPathForApp,
  writeMacUpdaterConfig,
} from './macos-updater-config.mjs'

const publish = [{
  provider: 'github',
  owner: 'David-chinese-wei',
  repo: 'Ella',
}]

const expected = {
  provider: 'github',
  owner: 'David-chinese-wei',
  repo: 'Ella',
  updaterCacheDirName: 'ella-updater',
}

const x64 = createMacUpdaterConfig({ arch: 'x64', publish })
assert.deepEqual(x64, expected)

const arm64 = createMacUpdaterConfig({ arch: 'arm64', publish })
assert.deepEqual(arm64, expected)

assert.throws(
  () => assertMacUpdaterConfig({ ...x64, repo: 'Other' }, 'x64', 'wrong x64 fixture'),
  /expected .*"Ella"/,
)
assert.throws(
  () => createMacUpdaterConfig({ arch: 'x64', publish: [{ ...publish[0], provider: 'generic', url: 'https://updates.example.invalid/ella' }] }),
  /expected .*"github"/,
)
assert.throws(
  () => createMacUpdaterConfig({ arch: 'arm64', publish: [] }),
  /publish configuration is missing/,
)

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ella-updater-config-test-'))
try {
  const apps = Object.fromEntries(['x64', 'arm64'].map(arch => {
    const appPath = path.join(tempRoot, arch, 'Ella.app')
    fs.mkdirSync(path.join(appPath, 'Contents', 'Resources'), { recursive: true })
    return [arch, appPath]
  }))
  writeMacUpdaterConfig({ appPath: apps.x64, arch: 'x64', publish })
  writeMacUpdaterConfig({ appPath: apps.arm64, arch: 'arm64', publish })
  assert.throws(
    () => assertMacUpdaterConfigFile(path.join(tempRoot, 'missing-app-update.yml'), 'arm64'),
    /is missing/,
  )
  assertMacUpdaterConfigFile(updaterConfigPathForApp(apps.x64), 'x64')
  assertMacUpdaterConfigFile(updaterConfigPathForApp(apps.arm64), 'arm64')
  for (const arch of ['x64', 'arm64']) {
    const content = fs.readFileSync(updaterConfigPathForApp(apps[arch]), 'utf8')
    assert.match(content, /provider: github/)
    assert.match(content, /owner: David-chinese-wei/)
    assert.match(content, /repo: Ella/)
    assert.doesNotMatch(content, /ella\.top|bailongma\.top/)
  }
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true })
}

console.log('macOS updater configuration tests passed (GitHub provider)')
