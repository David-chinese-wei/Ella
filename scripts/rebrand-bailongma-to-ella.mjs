#!/usr/bin/env node
/**
 * 一次性品牌替换脚本：BaiLongma / 白龙马 → Ella
 * 全项目统一替换（含前后端协议标识），保证一致性。
 * 跳过：node_modules, .git, dist, 备份目录, 二进制文件, 本脚本自身。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'ella_pre_brand_backup', 'BaiLongma-official', '.dev-test', 'data'])
const SKIP_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.icns', '.bmp', '.webp', '.svg', '.node', '.exe', '.dll', '.so', '.dylib', '.pak', '.db', '.db-wal', '.db-shm', '.apk', '.AppImage', '.zip', '.asar', '.gz', '.wasm', '.mp3', '.mp4', '.woff', '.woff2', '.ttf', '.pyc', '.bin'])

// 顺序很重要：长的/特殊的在前，避免子串互相破坏
const REPLACEMENTS = [
  [/BAILONGMA/g, 'ELLA'],
  [/BaiLongma/g, 'Ella'],
  [/Bailongma/g, 'Ella'],
  [/bailongma/g, 'ella'],
  [/小白龙/g, 'Ella'],
  [/白龙马/g, 'Ella'],
  [/Longma/g, 'Ella'],
  [/longma/g, 'ella'],
  [/LONGMA/g, 'ELLA'],
]

const SELF = path.resolve('scripts/rebrand-bailongma-to-ella.mjs')

let filesChanged = 0
let totalReplacements = 0
const changedList = []

function shouldSkip(rel) {
  const parts = rel.split(path.sep)
  if (parts.some(p => SKIP_DIRS.has(p))) return true
  const ext = path.extname(rel).toLowerCase()
  if (SKIP_EXT.has(ext)) return true
  if (path.resolve(rel) === SELF) return true
  // 跳过自身 tooling 的 release-console 测试快照（避免误伤，但一般没关系）
  return false
}

function walk(dir, rel = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? path.join(rel, entry.name) : entry.name
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(abs, relPath)
    } else if (entry.isFile()) {
      if (shouldSkip(relPath)) continue
      let content
      try { content = fs.readFileSync(abs, 'utf8') } catch { continue }
      // 快速跳过
      if (!/bailongma|白龙马|longma|小白龙/i.test(content)) continue
      let changed = 0
      let out = content
      for (const [re, to] of REPLACEMENTS) {
        const before = out
        out = out.replace(re, to)
        // 统计替换次数
        if (out !== before) {
          const matches = before.match(re)
          changed += matches ? matches.length : 0
        }
      }
      if (changed > 0) {
        fs.writeFileSync(abs, out, 'utf8')
        filesChanged++
        totalReplacements += changed
        changedList.push(`${relPath} (${changed})`)
      }
    }
  }
}

walk(ROOT)
console.log(`[rebrand] 完成: ${filesChanged} 文件, ${totalReplacements} 处替换`)
console.log('[rebrand] 部分改动文件:')
console.log(changedList.slice(0, 40).join('\n'))
fs.writeFileSync('/workspace/rebrand_changed_files.txt', changedList.join('\n') + '\n', 'utf8')
