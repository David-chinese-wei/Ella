/**
 * CSS 变量完整性校验：找出所有引用了 var(--x) 但 --x 未定义的规则，
 * 以及 color-mix() 语法错误（第二个参数必须是百分比，不是 0.x 小数）。
 * 这些坑的表现是「整条声明失效」→ 背景/颜色异常（用户看到的取色背景异常）。
 */
import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const brainUiRoot = path.join(root, 'src', 'ui', 'brain-ui')

function contentTypeFor(p) {
  const e = path.extname(p).toLowerCase()
  return { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' }[e] || 'text/plain; charset=utf-8'
}
function sendFile(res, fp) {
  try {
    const st = fs.statSync(fp); if (!st.isFile()) throw 0
    res.writeHead(200, { 'Content-Type': contentTypeFor(fp), 'Content-Length': st.size, 'Cache-Control': 'no-cache' })
    fs.createReadStream(fp).pipe(res)
  } catch { res.writeHead(404); res.end('nf') }
}
function isInside(p, c) { const r = path.relative(path.resolve(p), path.resolve(c)); return r === '' || (!!r && !r.startsWith('..') && !path.isAbsolute(r)) }
function sendJson(res, b) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)) }

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/brain-ui' || u.pathname === '/' || u.pathname === '/brain-ui.html') return sendFile(res, path.join(root, 'brain-ui.html'))
  if (u.pathname === '/activation-status') return sendJson(res, { activated: false })
  if (u.pathname === '/vendor/d3/d3.min.js') return sendFile(res, path.join(root, 'node_modules', 'd3', 'dist', 'd3.min.js'))
  if (u.pathname === '/site-assets/icon.png' || u.pathname === '/site-assets/browser-preview.png') return sendFile(res, path.join(root, 'build', 'icon.png'))
  if (u.pathname.startsWith('/src/ui/brain-ui/')) {
    const rel = decodeURIComponent(u.pathname.slice('/src/ui/brain-ui/'.length)); const ap = path.resolve(brainUiRoot, rel)
    if (!isInside(brainUiRoot, ap)) { res.writeHead(403); return res.end('f') }
    return sendFile(res, ap)
  }
  if (u.pathname.startsWith('/src/ui/scene-shell/')) {
    const sr = path.join(root, 'src', 'ui', 'scene-shell'); const rel = decodeURIComponent(u.pathname.slice('/src/ui/scene-shell/'.length)); const ap = path.resolve(sr, rel)
    if (!isInside(sr, ap)) { res.writeHead(403); return res.end('f') }
    return sendFile(res, ap)
  }
  sendJson(res, { ok: true })
})

const CHROME = ['/root/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p))
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  await page.goto(`${base}/brain-ui`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1800)

  const report = await page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement)
    const defined = new Set()
    // 收集根元素上已定义的自定义属性
    for (let i = 0; i < rootStyle.length; i++) {
      const name = rootStyle[i]
      if (name.startsWith('--')) defined.add(name)
    }
    // 主题块里定义的（可能在 [data-theme] 下）
    for (const sheet of document.styleSheets) {
      let rules
      try { rules = sheet.cssRules } catch { continue }
      for (const rule of rules) {
        if (!rule.selectorText) continue
        try {
          const cs = getComputedStyle(document.querySelector(rule.selectorText) || document.body)
          for (let i = 0; i < cs.length; i++) if (cs[i].startsWith('--')) defined.add(cs[i])
        } catch { /* 选择器匹配不到就算了 */ }
      }
    }

    const missing = new Map()
    const badMix = []
    const scan = (text, where) => {
      for (const m of text.matchAll(/var\(\s*(--[a-zA-Z0-9\-_]+)/g)) {
        if (!defined.has(m[1])) {
          if (!missing.has(m[1])) missing.set(m[1], new Set())
          missing.get(m[1]).add(where)
        }
      }
      // color-mix 第二个参数写成小数 → 整条声明失效
      for (const m of text.matchAll(/color-mix\([^;]*?,\s*(0\.\d+)\s*\)/g)) {
        badMix.push({ where, snippet: m[0].slice(0, 110) })
      }
    }

    for (const sheet of document.styleSheets) {
      let rules
      try { rules = sheet.cssRules } catch { continue }
      const href = sheet.href ? sheet.href.split('/').pop() : 'inline'
      const walk = (list, prefix) => {
        for (const rule of list) {
          if (rule.cssRules) { walk(rule.cssRules, prefix); continue }
          if (!rule.style) continue
          scan(rule.style.cssText, `${prefix}${rule.selectorText || ''}`)
        }
      }
      walk(rules, `${href}:`)
    }

    return {
      definedCount: defined.size,
      missingVars: [...missing.entries()].map(([k, v]) => ({ var: k, usedIn: [...v].slice(0, 3) })),
      badColorMix: badMix.slice(0, 20),
    }
  })

  console.log('已定义 CSS 变量数:', report.definedCount)
  console.log('引用了但未定义的变量:', report.missingVars.length)
  for (const m of report.missingVars) console.log('  ✗', m.var, '←', m.usedIn.join(' | '))
  console.log('color-mix 百分比语法错误:', report.badColorMix.length)
  for (const b of report.badColorMix) console.log('  ✗', b.where, '→', b.snippet)
} finally {
  await browser.close()
  await new Promise(r => server.close(r))
}
