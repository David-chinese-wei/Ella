import fs from 'node:fs'
import path from 'node:path'
import { Arch } from 'builder-util'
import { assertSingleArchitecture, listMachOFiles } from './macos-signing-lib.mjs'
import { writeMacUpdaterConfig } from './macos-updater-config.mjs'

function removeWrongArchitecture(unpackedNodeModules, arch) {
  const other = arch === 'arm64' ? 'x64' : 'arm64'
  for (const scope of ['@img', '']) {
    const base = scope ? path.join(unpackedNodeModules, scope) : unpackedNodeModules
    if (!fs.existsSync(base)) continue
    for (const name of fs.readdirSync(base)) {
      if (name === 'sharp' || name === 'sherpa-onnx') continue
      if (!/^(sharp|sharp-libvips|sherpa-onnx)-/.test(name)) continue
      if (/-(?:linux|linuxmusl|win32)/.test(name)
        || name.endsWith(`-darwin-${other}`)
        || name.endsWith('-darwin-universal')) {
        fs.rmSync(path.join(base, name), { recursive: true, force: true })
      }
    }
  }
  const onnxRoot = path.join(unpackedNodeModules, 'onnxruntime-node', 'bin', 'napi-v3')
  for (const platform of ['linux', 'win32']) fs.rmSync(path.join(onnxRoot, platform), { recursive: true, force: true })
  fs.rmSync(path.join(onnxRoot, 'darwin', other), { recursive: true, force: true })
}

export default async function afterPackMac(context) {
  if (context.electronPlatformName !== 'darwin') return
  const arch = Arch[context.arch]
  if (!['x64', 'arm64'].includes(arch)) throw new Error(`Unsupported macOS package architecture: ${arch}`)
  const expectedMachArch = arch === 'x64' ? 'x86_64' : 'arm64'
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const updaterConfigPath = writeMacUpdaterConfig({
    appPath,
    arch,
    publish: context.packager.config.publish,
    updaterCacheDirName: context.packager.appInfo.updaterCacheDirName,
  })
  const unpackedNodeModules = path.join(appPath, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules')
  removeWrongArchitecture(unpackedNodeModules, arch)
  if (process.platform === 'darwin') {
    const code = listMachOFiles(appPath)
    for (const filePath of code) assertSingleArchitecture(filePath, expectedMachArch)
    console.log(`[after-pack:mac] ${arch} architecture audit passed for ${code.length} Mach-O files`)
  } else {
    console.log(`[after-pack:mac] ${arch} cross-build host: skipped lipo architecture audit`)
  }
  console.log(`[after-pack:mac] wrote ${arch} updater config before signing: ${updaterConfigPath}`)
}
