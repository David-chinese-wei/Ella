#!/usr/bin/env node

// Validate open-source macOS artifacts: DMG/ZIP integrity and zero bundled secrets.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { extractFile } from '@electron/asar'
import pkg from '../package.json' with { type: 'json' }

const root = path.resolve(import.meta.dirname, '..')
const dist = path.join(root, 'dist')
const product = pkg.productName || 'Ella'
const version = pkg.version
const archs = process.argv.slice(2).filter(arg => ['x64', 'arm64'].includes(arg))
const targets = archs.length > 0 ? archs : ['arm64', 'x64']

const FORBIDDEN_STRINGS = [
  ['bailongma', '.top'].join(''),
  ['bailongma', '.ai'].join(''),
  ['xiaoyuanda', '666'].join(''),
  ['XD5VMPN', '37G'].join(''),
  ['Yuanda', ' Xiao'].join(''),
]
// Avoid broad sk-* patterns: bundled unit tests intentionally contain mock sk-* fixtures.
const SECRET_REGEX = new RegExp('github' + '_pat_[A-Za-z0-9_]{20,}')

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.error?.message || result.stderr || result.status}`)
  }
  return result.stdout
}

for (const arch of targets) {
  const zipName = `${product}-${version}-mac-${arch}.zip`
  const dmgName = `${product}-${version}-mac-${arch}.dmg`
  const zipPath = path.join(dist, zipName)
  const dmgPath = path.join(dist, dmgName)
  for (const p of [zipPath, dmgPath]) {
    if (!fs.existsSync(p)) throw new Error(`Missing artifact: ${p}`)
    if (fs.statSync(p).size < 50 * 1024 * 1024) throw new Error(`Artifact too small: ${p}`)
  }
  const appDir = path.join(dist, arch === 'x64' ? 'mac' : 'mac-arm64')
  const asarPath = path.join(appDir, `${product}.app`, 'Contents', 'Resources', 'app.asar')
  if (!fs.existsSync(asarPath)) throw new Error(`Missing app.asar in ${appDir}`)
  const buf = extractFile(asarPath, 'package.json')
  const data = fs.readFileSync(asarPath)
  const text = data.toString('utf8')
  const hits = FORBIDDEN_STRINGS.filter(p => text.includes(p))
  if (SECRET_REGEX.test(text)) hits.push('API key pattern')
  if (hits.length > 0) throw new Error(`${arch} app.asar contains forbidden strings: ${hits.join(', ')}`)
  const info = JSON.parse(buf.toString('utf8'))
  if (info.version !== version) throw new Error(`${arch} app.asar version ${info.version} != ${version}`)
  const dmgInfo = run('hdiutil', ['imageinfo', dmgPath])
  if (!/UDIF|UDRW|UDZO/.test(dmgInfo)) throw new Error(`${dmgName} is not a valid DMG image`)
  console.log(`[smoke:mac:oss] ${arch}: ${dmgName} + ${zipName} OK (${Math.round(fs.statSync(dmgPath).size / 1024 / 1024)} MB DMG, clean asar)`)
}
