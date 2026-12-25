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
  if (u.pathname === '/agent-profile') return sendJson(res, { ok: true, profile: { name: 'SmokeElia', tagline: 'TESTING UI LAYOUT' } })
  sendJson(res, { ok: true })
})

const CHROME = ['/root/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p))
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  await page.addInitScript(() => {
    localStorage.setItem('ella-ui-language', 'zh-CN')
    window.ella = { isElectron: true, platform: 'darwin', getZoomFactor: () => 1.1, setZoomFactor: () => {},
      browserEmbed: { update: () => Promise.resolve({ok:true}), hide: () => Promise.resolve({ok:true}), getState: () => Promise.resolve({visible:false}) } }
  })
  await page.goto(`${base}/brain-ui`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)

  const info = await page.evaluate(() => {
    const out = {}
    const pick = (el) => {
      if (!el) return null
      const cs = getComputedStyle(el); const r = el.getBoundingClientRect()
      return {
        tag: el.tagName, id: el.id, cls: (typeof el.className === 'string' ? el.className : ''),
        rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) },
        bg: cs.backgroundColor, bgImage: cs.backgroundImage.slice(0, 90),
        border: cs.border, radius: cs.borderRadius, shadow: cs.boxShadow.slice(0, 140),
        padding: cs.padding, margin: cs.margin, position: cs.position, overflow: cs.overflow, z: cs.zIndex,
        backdrop: cs.backdropFilter,
      }
    }
    out.musicBtn = !!document.getElementById('music-btn')
    out.musicPanel = !!document.getElementById('music-panel')
    out.ellaPlatform = window.ella?.platform
    out.hasMediaApi = typeof window.ellaMedia
    out.voicePanel = pick(document.querySelector('#voice-panel'))
    out.voiceCanvasCard = pick(document.querySelector('.voice-canvas-card'))
    out.canvas = pick(document.querySelector('#voice-canvas'))
    out.streamMeta = pick(document.querySelector('.stream-meta'))
    out.aiActivity = pick(document.querySelector('.ai-activity'))
    out.legend = pick(document.querySelector('#legend'))

    // 命中测试：卡片底部边缘一带
    const card = document.querySelector('.voice-canvas-card')
    const cr = card.getBoundingClientRect()
    const probes = []
    for (const y of [cr.bottom - 6, cr.bottom + 2, cr.bottom + 10, cr.bottom + 20, cr.bottom + 32]) {
      const el = document.elementFromPoint(Math.round(cr.left + cr.width / 2), Math.round(y))
      const chain = []
      let e = el
      while (e && chain.length < 5) { chain.push(e.tagName + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ').join('.') : '')); e = e.parentElement }
      probes.push({ y: Math.round(y), hit: chain })
    }
    out.probes = probes

    // voice-panel 的所有子元素
    out.voicePanelChildren = [...document.querySelectorAll('#voice-panel > *')].map(pick)
    // panel-l1 直属子元素
    out.panelChildren = [...document.querySelectorAll('#panel-l1 > *')].map(el => {
      const r = el.getBoundingClientRect()
      return { tag: el.tagName, id: el.id, cls: typeof el.className === 'string' ? el.className : '', top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) }
    })
    return out
  })
  console.log(JSON.stringify(info, null, 2))
} finally {
  await browser.close()
  await new Promise(r => server.close(r))
}
