/**
 * 音乐模块 + 左栏语音球的图形化验证。
 * 用法：node scripts/diag-music.mjs [theme] [hasCover]
 *   theme   : arctic（默认）| violet | rose | phosphor | sand
 *   hasCover: 1 用一张内嵌渐变封面（走图片取色）, 0 无封面（走文字派生色）
 */
import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const brainUiRoot = path.join(root, 'src', 'ui', 'brain-ui')

const THEME = process.argv[2] || 'arctic'
const WITH_COVER = (process.argv[3] || '0') === '1'

function contentTypeFor(p) {
  const e = path.extname(p).toLowerCase()
  return { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }[e] || 'text/plain; charset=utf-8'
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
  if (u.pathname === '/agent-profile') return sendJson(res, { ok: true, profile: { name: 'Ella', tagline: 'COGNITIVE SURFACE' } })
  sendJson(res, { ok: true })
})

const COVER = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5f6d"/><stop offset="0.5" stop-color="#ffc371"/><stop offset="1" stop-color="#2b5876"/></linearGradient></defs><rect width="240" height="240" fill="url(#g)"/></svg>`
)}`

const CHROME = ['/root/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p))
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] })
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
const outDir = path.join(root, 'build')
fs.mkdirSync(outDir, { recursive: true })

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`${base}/brain-ui`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), THEME)
  await page.waitForTimeout(400)

  await page.evaluate(({ cover }) => {
    window.ellaMedia?.showMusic?.({
      title: '夜空中最亮的星',
      artist: '逃跑计划',
      cover: cover || '',
      src: '',
      autoplay: false,
    })
  }, { cover: WITH_COVER ? COVER : '' })
  await page.waitForTimeout(1500)

  const info = await page.evaluate(() => {
    const panel = document.querySelector('#music-panel')
    const cs = panel ? getComputedStyle(panel) : null
    const kicker = document.querySelector('#music-panel .l2-module-kicker')
    const title = document.querySelector('#music-meta-title')
    const root = getComputedStyle(document.documentElement)
    return {
      panelVisible: panel ? !panel.hidden : false,
      bodyClass: document.body.className,
      musicVars: {
        c1: root.getPropertyValue('--music-c1').trim(),
        c2: root.getPropertyValue('--music-c2').trim(),
        c3: root.getPropertyValue('--music-c3').trim(),
      },
      panelStyle: cs ? {
        bg: cs.backgroundColor, bgImage: cs.backgroundImage.slice(0, 120),
        border: cs.border, radius: cs.borderRadius, shadow: cs.boxShadow.slice(0, 90),
        color: cs.color, backdrop: cs.backdropFilter,
      } : null,
      kickerColor: kicker ? getComputedStyle(kicker).color : null,
      titleText: title ? title.textContent : null,
      titleColor: title ? getComputedStyle(title).color : null,
      backdropOpacity: (() => {
        const b = document.querySelector('#music-color-backdrop')
        return b ? getComputedStyle(b).opacity : null
      })(),

      playBtn: (() => {
        const b = document.querySelector('#music-panel .music-ctrl-play')
        if (!b) return null
        const c = getComputedStyle(b)
        return { bg: c.backgroundColor, bgImage: c.backgroundImage.slice(0,120), color: c.color, w: c.width, h: c.height, border: c.border }
      })(),
      stageHead: (() => {
        const b = document.querySelector('#music-panel .media-stage-head')
        if (!b) return null
        const c = getComputedStyle(b)
        return { bg: c.backgroundColor, bgImage: c.backgroundImage.slice(0,80), border: c.border, shadow: c.boxShadow, backdrop: c.backdropFilter, radius: c.borderRadius }
      })(),
      ctrl: (() => {
        const b = document.querySelector('#music-panel .music-ctrl')
        if (!b) return null
        const c = getComputedStyle(b)
        return { bg: c.backgroundColor, bgImage: c.backgroundImage.slice(0,80), color: c.color }
      })(),
      l1VoicePanel: (() => {
        const vp = document.querySelector('#voice-panel')
        const vcs = vp ? getComputedStyle(vp) : null
        return vcs ? { bg: vcs.backgroundColor, radius: vcs.borderRadius, shadow: vcs.boxShadow, border: vcs.border } : null
      })(),
    }
  })
  console.log(JSON.stringify(info, null, 2))

  const tag = `${THEME}-${WITH_COVER ? 'cover' : 'nocover'}`
  await page.screenshot({ path: path.join(outDir, `diag-music-${tag}.png`) })
  const l2 = await page.$('#panel-l2'); if (l2) await l2.screenshot({ path: path.join(outDir, `diag-music-l2-${tag}.png`) })
  const l1 = await page.$('#panel-l1'); if (l1) await l1.screenshot({ path: path.join(outDir, `diag-music-l1-${tag}.png`) })
  console.log('[shot]', path.join(outDir, `diag-music-${tag}.png`))
  if (errors.length) console.error('[errors]', errors.join('\n'))
} finally {
  await browser.close()
  await new Promise(r => server.close(r))
}
