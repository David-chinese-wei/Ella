#!/usr/bin/env node

// Sign open-source release artifacts with a self-signed identity.
// Never stores private keys or passphrases in the repository.
// Environment:
//   ELLA_SIGN_IDENTITY   signer common name (default: small-star-wei)
//   ELLA_SIGN_ORG        signer organization (default: dianxingkeji)
//   ELLA_SIGN_P12        path to PKCS#12 certificate for Windows Authenticode
//   ELLA_SIGN_PASSWORD   passphrase for the certificate / GPG key
//   ELLA_GPG_KEY         GPG key UID for Linux AppImage detached signature
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import pkg from '../package.json' with { type: 'json' }

const root = path.resolve(import.meta.dirname, '..')
const dist = path.join(root, 'dist')
const identity = process.env.ELLA_SIGN_IDENTITY || 'small-star-wei'
const org = process.env.ELLA_SIGN_ORG || 'dianxingkeji'
const password = process.env.ELLA_SIGN_PASSWORD || ''

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) throw new Error(`${command} failed: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`)
}

function signWindows(p12, pass) {
  if (!p12 || !fs.existsSync(p12)) throw new Error('ELLA_SIGN_P12 must point to a self-signed PKCS#12 certificate')
  const targets = [
    path.join(dist, `Ella-Setup-${pkg.version}.exe`),
    path.join(dist, 'win-unpacked', 'Ella.exe'),
  ].filter(p => fs.existsSync(p))
  for (const target of targets) {
    const tmp = `${target}.signed`
    run('osslsigncode', [
      'sign', '-pkcs12', p12, '-pass', pass, '-h', 'sha256',
      '-n', `${pkg.productName || 'Ella'} ${pkg.version}`,
      '-i', 'https://github.com/David-chinese-wei/Ella',
      '-in', target, '-out', tmp,
    ])
    fs.renameSync(tmp, target)
    console.log(`[sign:oss] Windows signed: ${path.basename(target)}`)
  }
}

function signLinux(gpgKey, pass) {
  const appImage = path.join(dist, `Ella-${pkg.version}-linux-x86_64.AppImage`)
  if (!fs.existsSync(appImage)) throw new Error(`AppImage not found: ${appImage}`)
  const key = gpgKey || `${identity} (${org})`
  const args = ['--batch', '--yes', '--pinentry-mode', 'loopback']
  if (pass) args.push('--passphrase', pass)
  args.push('--local-user', key, '--armor', '--detach-sign', '--output', `${appImage}.asc`, appImage)
  run('gpg', args)
  console.log(`[sign:oss] Linux detached signature: ${path.basename(appImage)}.asc`)
}

function signMacOS() {
  const apps = ['dist/mac/Ella.app', 'dist/mac-arm64/Ella.app'].map(p => path.join(root, p)).filter(p => fs.existsSync(p))
  for (const app of apps) {
    run('codesign', ['--force', '--deep', '--sign', identity, app])
    console.log(`[sign:oss] macOS signed with "${identity}": ${path.relative(root, app)}`)
  }
}

const platform = process.argv[2] || process.platform
if (platform === 'win32') signWindows(process.env.ELLA_SIGN_P12, password)
else if (platform === 'linux') signLinux(process.env.ELLA_GPG_KEY, password)
else if (platform === 'darwin') signMacOS()
else throw new Error(`Unsupported platform: ${platform} (expected win32, linux, darwin)`)
