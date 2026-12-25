/**
 * 本轮修复的端到端图形化验证：
 *  1. 左栏（#panel-l1）真实重叠检测（排除父子包含关系，只看「兄弟元素互相压住」）
 *  2. 模拟语音输出（注入真实 Web Audio analyser → 语言球随声波跳动）
 *  3. 模拟音乐播放（右栏音乐卡片置顶 + 取色）
 *  4. 输出首页 / 左栏 / 右栏截图
 * 运行：node scripts/verify-fix.mjs
 */
import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const brainUiRoot = path.join(root, 'src', 'ui', 'brain-ui')
const OUT = path.join(root, 'build', 'verify')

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

const CHROME = ['/root/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p))
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] })
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
fs.mkdirSync(OUT, { recursive: true })

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`${base}/brain-ui`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2200)

  // ── 1. 左栏重叠检测（只比较「互不为祖先」的兄弟元素）──────────────────
  const overlap = await page.evaluate(() => {
    const panel = document.querySelector('#panel-l1')
    const nodes = [...panel.querySelectorAll('*')].filter(el => {
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      if (r.width < 4 || r.height < 4) return false
      if (cs.position === 'absolute' || cs.position === 'fixed') return false
      if (cs.visibility === 'hidden' || cs.opacity === '0') return false
      return true
    })
    const hits = []
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const A = nodes[i], B = nodes[j]
        if (A.contains(B) || B.contains(A)) continue
        const a = A.getBoundingClientRect(), b = B.getBoundingClientRect()
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (ox > 2 && oy > 2) {
          hits.push({
            a: A.tagName + (A.id ? '#' + A.id : '') + (typeof A.className === 'string' && A.className ? '.' + A.className.trim().split(/\s+/).join('.') : ''),
            b: B.tagName + (B.id ? '#' + B.id : '') + (typeof B.className === 'string' && B.className ? '.' + B.className.trim().split(/\s+/).join('.') : ''),
            overlapX: Math.round(ox), overlapY: Math.round(oy),
          })
        }
      }
    }
    const vp = document.querySelector('#voice-panel')
    const card = document.querySelector('.voice-canvas-card')
    const vcs = getComputedStyle(vp)
    return {
      overlappingPairs: hits,
      voicePanel: { bg: vcs.backgroundColor, radius: vcs.borderRadius, shadow: vcs.boxShadow },
      voiceCardRect: card ? (r => ({ top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }))(card.getBoundingClientRect()) : null,
    }
  })

  // ── 2. 模拟语音输出：注入真实 analyser，让语言球随声波跳动 ──────────
  await page.evaluate(async () => {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 256
    analyser.smoothingTimeConstant = 0.6
    gain.gain.value = 0.0001
    osc.type = 'sawtooth'
    osc.frequency.value = 168
    // 用 LFO 调制音量，模拟语音的起伏节奏
    const lfo = ctx.createOscillator()
    const lfoGain = ctx.createGain()
    lfo.frequency.value = 3.4
    lfoGain.gain.value = 0.22
    lfo.connect(lfoGain).connect(gain.gain)
    osc.connect(gain).connect(analyser)
    analyser.connect(ctx.destination)
    osc.start(); lfo.start()
    await ctx.resume?.()
    window.__ellaVoice?.setTTSAnalyser?.(analyser)
    window.__mockAudio = { ctx, osc, gain, lfo }
  })
  await page.waitForTimeout(900)

  // ── 3. 模拟音乐播放 ─────────────────────────────────────────────────
  await page.evaluate(() => {
    window.ellaMedia?.showMusic?.({
      title: '夜空中最亮的星', artist: '逃跑计划', cover: '', src: '', autoplay: false,
    })
  })
  await page.waitForTimeout(1600)

  const musicState = await page.evaluate(() => {
    const panel = document.querySelector('#music-panel')
    const cs = panel ? getComputedStyle(panel) : null
    const root = getComputedStyle(document.documentElement)
    const l2 = [...document.querySelectorAll('#l2-dashboard > *')].filter(el => !el.hidden)
    return {
      visible: panel ? !panel.hidden : false,
      isFirstInDashboard: l2[0] === panel,
      c1: root.getPropertyValue('--music-c1').trim(),
      bg: cs ? cs.backgroundColor : null,
      bgImage: cs ? cs.backgroundImage.slice(0, 90) : null,
      border: cs ? cs.border : null,
      radius: cs ? cs.borderRadius : null,
    }
  })

  // 语言球是否在跳（采样两次 canvas 亮度差）
  const bounce = await page.evaluate(async () => {
    const c = document.querySelector('#voice-canvas')
    const grab = () => {
      const ctx = c.getContext('2d')
      const d = ctx.getImageData(0, 0, c.width, c.height).data
      let sum = 0
      for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2]
      return sum
    }
    const a = grab()
    await new Promise(r => setTimeout(r, 420))
    const b = grab()
    return { a, b, delta: Math.abs(b - a) }
  })

  console.log('── 左栏重叠检测 ──')
  console.log(overlappingPairsText(overlap.overlappingPairs))
  console.log('  #voice-panel:', JSON.stringify(overlap.voicePanel))
  console.log('  .voice-canvas-card:', JSON.stringify(overlap.voiceCardRect))
  console.log('── 音乐卡片 ──')
  console.log(' ', JSON.stringify(musicState))
  console.log('── 语言球跳动（canvas 像素亮度差）──')
  console.log(' ', JSON.stringify(bounce))

  await page.screenshot({ path: path.join(OUT, 'home-music-playing.png') })
  const l1 = await page.$('#panel-l1'); if (l1) await l1.screenshot({ path: path.join(OUT, 'panel-l1.png') })
  const l2 = await page.$('#panel-l2'); if (l2) await l2.screenshot({ path: path.join(OUT, 'panel-l2.png') })
  console.log('[shots]', OUT)
  if (errors.length) console.error('[page errors]', errors.join('\n'))
} finally {
  await browser.close()
  await new Promise(r => server.close(r))
}

function overlappingPairsText(hits) {
  if (!hits.length) return '  ✓ 左栏无兄弟元素互相重叠'
  return hits.map(h => `  ✗ ${h.a} ⨯ ${h.b}  (${h.overlapX}×${h.overlapY}px)`).join('\n')
}
