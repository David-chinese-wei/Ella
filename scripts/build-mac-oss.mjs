#!/usr/bin/env node

// Open-source macOS release build: no original developer identity, no notarization.
// Produces ad-hoc signed DMG + ZIP for arm64 and/or x64 on a macOS host.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import pkg from '../package.json' with { type: 'json' }

const electronVersion = '33.4.11'
const supportedArchs = new Set(['x64', 'arm64'])
const args = process.argv.slice(2)
const archs = args.filter(arg => supportedArchs.has(arg))
const unknown = args.filter(arg => !supportedArchs.has(arg))
if (unknown.length > 0) {
  console.error(`[build:mac:oss] unsupported argument: ${unknown.join(', ')}`)
  process.exit(1)
}
const targets = archs.length > 0 ? archs : ['arm64', 'x64']

if (process.platform !== 'darwin') {
  console.error('[build:mac:oss] must run on macOS (needs xcrun, codesign, lipo, hdiutil)')
  process.exit(1)
}

const env = {
  ...process.env,
  ELLA_OSS_BUILD: '1',
  ELLA_NOTARY_MODE: 'skip',
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', env })
  if (result.error) {
    console.error(`[build:mac:oss] ${command} failed: ${result.error.message}`)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('node', ['scripts/check-native-dependency-versions.mjs'])
run('node', ['scripts/prepare-node-runtime.mjs', '--platform=darwin', ...targets.map(arch => `--arch=${arch}`)])

for (const arch of targets) {
  console.log(`[build:mac:oss] building ${arch} native speech helper`)
  run('node', ['scripts/build-macos-speech.mjs', arch, '--required'])
  console.log(`[build:mac:oss] rebuilding better-sqlite3 for Electron ${electronVersion} (${arch})`)
  run('node', [
    './node_modules/@electron/rebuild/lib/cli.js',
    '-f', '-w', 'better-sqlite3', '-v', electronVersion, '-a', arch,
  ])
  console.log(`[build:mac:oss] packaging unsigned/ad-hoc ${arch} DMG and ZIP`)
  run('node', [
    './node_modules/electron-builder/cli.js',
    '--mac', 'dmg', 'zip', `--${arch}`,
    '--publish', 'never',
    '--config.mac.notarize=false',
    '--config.mac.identity=null',
    '--config.mac.forceCodeSigning=false',
  ])
}

fs.writeFileSync(path.resolve('dist', 'mac-oss-build-metadata.json'), `${JSON.stringify({
  version: pkg.version,
  archs: targets,
  oss: true,
  signed: 'ad-hoc',
}, null, 2)}\n`)
run('node', ['scripts/smoke-mac-oss.mjs', ...targets])
console.log(`[build:mac:oss] completed ${targets.join(', ')}`)
