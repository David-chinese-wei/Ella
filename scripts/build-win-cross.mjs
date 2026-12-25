#!/usr/bin/env node
/**
 * build-win-cross.mjs — 在 Linux/macOS 上交叉构建 Windows x64 NSIS 安装包。
 *
 * 与 build-win.mjs 的区别：
 *  - 不调用 validateWindowsBuildHost()（那是给 Windows 本机构建用的强校验）。
 *  - 不调用 inspectWindowsSignature()（Authenticode 需要 Windows 机器上的
 *    powershell + 真实证书；交叉构建产物保持 unsigned，可正常安装使用）。
 *  - 仍然复用官方的依赖版本校验、Windows 原生依赖校验、node-runtime 准备、
 *    PE 架构校验与产物 smoke 检查，保证产物与 Windows 本机构建一致。
 *
 * 前置条件（Linux）：
 *  1. 安装 wine + wine32（electron-builder 用它跑 NSIS 编译器与 rcedit）。
 *  2. better-sqlite3 的 build/Release/better_sqlite3.node 必须是 win32-x64、
 *     Electron ABI 130 的预编译二进制（npmRebuild=false，不会自动重编译）：
 *       cd node_modules/better-sqlite3 && \
 *       prebuild-install -r electron -t <electron版本> --platform win32 --arch x64 --force
 *  3. sharp/sherpa/onnxruntime 的 win32-x64 原生依赖已随 npm ci 安装。
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function run(command, args, options = {}) {
  console.log(`[build:win-cross] ${path.basename(command)} ${args.join(' ')}`)
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: 'inherit',
    windowsHide: true,
    shell: false,
    ...options,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`)
}

function packageMetadata() {
  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
  const electronVersion = String(pkg.devDependencies?.electron || '').trim()
  if (!/^\d+\.\d+\.\d+$/.test(electronVersion)) throw new Error('devDependencies.electron must be pinned to an exact version')
  return { pkg, electronVersion }
}

function peMachineFromBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 0x40 || buffer.toString('ascii', 0, 2) !== 'MZ') return null
  const peOffset = buffer.readUInt32LE(0x3c)
  if (peOffset < 0 || peOffset + 6 > buffer.length) return null
  if (buffer.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0') return null
  return buffer.readUInt16LE(peOffset + 4)
}

function assertPeX64(filePath, label = path.basename(filePath)) {
  if (!fs.existsSync(filePath)) throw new Error(`${label} is missing: ${filePath}`)
  const fd = fs.openSync(filePath, 'r')
  const header = Buffer.alloc(4096)
  let bytesRead
  try {
    bytesRead = fs.readSync(fd, header, 0, header.length, 0)
  } finally {
    fs.closeSync(fd)
  }
  const machine = peMachineFromBuffer(header.subarray(0, bytesRead))
  if (machine !== 0x8664) {
    const actual = machine === null ? 'not a PE executable' : `PE machine 0x${machine.toString(16)}`
    throw new Error(`${label} must be Windows x64 (${actual}): ${filePath}`)
  }
  return filePath
}

async function main() {
  if (process.platform === 'win32') {
    // 在 Windows 上直接走官方脚本更合适（含 Authenticode 校验）。
    console.log('[build:win-cross] 检测到 Windows 宿主，建议改用 npm run build:win:unsigned')
  }
  const { pkg } = packageMetadata()

  // 1) 依赖版本一致性（better-sqlite3 精确版本）
  run(process.execPath, ['scripts/check-native-dependency-versions.mjs'])

  // 2) Windows 原生依赖：sharp-win32-x64 / sherpa-onnx-win-x64 / onnxruntime win32-x64
  //    复用官方校验函数的逻辑（内联，避免改动 build-win.mjs 导出）。
  const { validateWindowsNativeDependencies } = await import('./build-win.mjs')
  validateWindowsNativeDependencies(projectRoot)

  // 3) 确认 better-sqlite3 已是 win32-x64 二进制
  assertPeX64(
    path.join(projectRoot, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node'),
    'better-sqlite3 win32-x64 binding',
  )

  // 4) 校验 win32 node-runtime（extraResources 依赖 build/node-runtime/win-x64）
  //    prepare-node-runtime.mjs 会尝试 execute node.exe 做验证，Windows 二进制
  //    在 Linux 上无法执行（EACCES）；这里改为静态校验 PE 架构，等价且跨平台安全。
  const nodeRuntimeExe = path.join(projectRoot, 'build', 'node-runtime', 'win-x64', 'node.exe')
  const nodeRuntimeLicense = path.join(projectRoot, 'build', 'node-runtime', 'win-x64', 'LICENSE.node.txt')
  if (!fs.existsSync(nodeRuntimeExe) || !fs.existsSync(nodeRuntimeLicense)) {
    throw new Error('build/node-runtime/win-x64 缺少 node.exe 或 LICENSE.node.txt。请在已安装匹配 Windows Node 的环境执行：node scripts/prepare-node-runtime.mjs --platform=win32 --arch=x64')
  }
  assertPeX64(nodeRuntimeExe, 'staged node.exe')

  // 5) 交给 electron-builder 打包 NSIS（npmRebuild=false，跳过原生重编译；
  //    macOS 签名钩子在 win 平台自动跳过）。
  run(process.execPath, ['./node_modules/electron-builder/cli.js', '--win', 'nsis', '--x64', '--publish', 'never'])

  // 6) 校验产物
  const installer = path.join(projectRoot, 'dist', `Ella-Setup-${pkg.version}.exe`)
  if (!fs.existsSync(installer) || fs.statSync(installer).size === 0) {
    throw new Error(`NSIS installer is missing or empty: ${installer}`)
  }
  // NSIS 引导程序可能是 32 位；以 win-unpacked/Ella.exe 作为应用架构的权威校验。
  assertPeX64(path.join(projectRoot, 'dist', 'win-unpacked', 'Ella.exe'), 'packaged Ella executable')
  // 校验 asar 内 unpacked 的 better-sqlite3 也是 win32-x64
  assertPeX64(
    path.join(projectRoot, 'dist', 'win-unpacked', 'resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node'),
    'packaged better-sqlite3 win32-x64 binding',
  )

  console.log(`[build:win-cross] Ella ${pkg.version} Windows x64 NSIS 安装包构建完成（未签名）: ${installer}`)
}

main().catch(error => {
  console.error(`[build:win-cross] ${error?.message || error}`)
  process.exit(1)
})
