/**
 * 左栏（#panel-l1）几何重叠诊断。
 * 用途：定位「用户消息处理器 / 语音球卡片 / 图例统计」之间的视觉重叠。
 * 运行：node scripts/diag-l1-overlap.mjs [viewportWidth] [viewportHeight]
 */
import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const brainUiRoot = path.join(root, 'src', 'ui', 'brain-ui')

const VIEW_W = Number(process.argv[2] || 1280)
const VIEW_H = Number(process.argv[3] || 840)

function contentTypeFor(filePath) {
  switch (path.extname(filePath).toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8'
    case '.js': return 'text/javascript; charset=utf-8'
    case '.css': return 'text/css; charset=utf-8'
    case '.json': return 'application/json; charset=utf-8'
    case '.png': return 'image/png'
    case '.svg': return 'image/svg+xml'
    case '.woff2': return 'font/woff2'
    default: return 'text/plain; charset=utf-8'
  }
}

function sendFile(res, filePath) {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) throw new Error('not a file')
    res.writeHead(200, {
      'Content-Type': contentTypeFor(filePath),
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
    })
    fs.createReadStream(filePath).pipe(res)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
}

function isPathInside(parentDir, candidatePath) {
  const parent = path.resolve(parentDir)
  const candidate = path.resolve(candidatePath)
  const relative = path.relative(parent, candidate)
  return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative))
}

function sendJson(res, body) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/brain-ui' || url.pathname === '/brain-ui.html' || url.pathname === '/') {
      sendFile(res, path.join(root, 'brain-ui.html'))
      return
    }
    if (url.pathname === '/activation-status') {
      sendJson(res, { activated: false })
      return
    }
    if (url.pathname === '/vendor/d3/d3.min.js') {
      sendFile(res, path.join(root, 'node_modules', 'd3', 'dist', 'd3.min.js'))
      return
    }
    if (url.pathname === '/site-assets/browser-preview.png') {
      sendFile(res, path.join(root, 'build', 'icon.png'))
      return
    }
    if (url.pathname === '/site-assets/icon.png') {
      sendFile(res, path.join(root, 'build', 'icon.png'))
      return
    }
    if (url.pathname.startsWith('/src/ui/brain-ui/')) {
      const rel = decodeURIComponent(url.pathname.slice('/src/ui/brain-ui/'.length))
      const assetPath = path.resolve(brainUiRoot, rel)
      if (!isPathInside(brainUiRoot, assetPath)) {
        res.writeHead(403); res.end('forbidden'); return
      }
      sendFile(res, assetPath)
      return
    }
    if (url.pathname.startsWith('/src/ui/scene-shell/')) {
      const shellRoot = path.join(root, 'src', 'ui', 'scene-shell')
      const rel = decodeURIComponent(url.pathname.slice('/src/ui/scene-shell/'.length))
      const assetPath = path.resolve(shellRoot, rel)
      if (!isPathInside(shellRoot, assetPath)) {
        res.writeHead(403); res.end('forbidden'); return
      }
      sendFile(res, assetPath)
      return
    }
    if (url.pathname === '/agent-profile') {
      sendJson(res, { ok: true, profile: { name: 'SmokeElia', tagline: 'TESTING UI LAYOUT' } })
      return
    }
    sendJson(res, { ok: true })
  })
}

const OVERLAP_PROBE = `(() => {
  const sel = [
    '.panel-identity',
    '.stream-meta',
    '.ai-activity',
    '#voice-panel',
    '.voice-canvas-card',
    '#voice-canvas',
    '.voice-transcript',
    '#legend',
    '.legend-item',
    '.stream',
    '.panel-actions',
    '#jarvis-orb-card',
  ];
  const rects = [];
  for (const s of sel) {
    document.querySelectorAll(s).forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const cs = getComputedStyle(el);
      rects.push({
        sel: s,
        idx: i,
        id: el.id || '',
        cls: el.className && typeof el.className === 'string' ? el.className.slice(0, 60) : '',
        top: Math.round(r.top), bottom: Math.round(r.bottom),
        left: Math.round(r.left), right: Math.round(r.right),
        w: Math.round(r.width), h: Math.round(r.height),
        position: cs.position,
        overflow: cs.overflow,
        z: cs.zIndex,
        display: cs.display,
      });
    });
  }
  const panel = document.querySelector('#panel-l1');
  const pr = panel ? panel.getBoundingClientRect() : null;
  const pcs = panel ? getComputedStyle(panel) : null;
  const overlaps = [];
  for (let a = 0; a < rects.length; a++) {
    for (let b = a + 1; b < rects.length; b++) {
      const A = rects[a], B = rects[b];
      if (A.sel === B.sel && A.idx !== B.idx) { /* same-selector siblings still compare */ }
      const ox = Math.min(A.right, B.right) - Math.max(A.left, B.left);
      const oy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
      if (ox > 1 && oy > 1) {
        // 同一层容器-子元素关系不算视觉重叠
        overlaps.push({
          a: A.sel + (A.idx ? '#' + A.idx : '') + ' [' + A.cls + ']',
          b: B.sel + (B.idx ? '#' + B.idx : '') + ' [' + B.cls + ']',
          overlapX: Math.round(ox), overlapY: Math.round(oy),
        });
      }
    }
  }
  return {
    panel: pr ? { top: Math.round(pr.top), bottom: Math.round(pr.bottom), left: Math.round(pr.left), right: Math.round(pr.right), w: Math.round(pr.width), h: Math.round(pr.height) } : null,
    panelStyle: pcs ? { position: pcs.position, overflow: pcs.overflow, display: pcs.display, flexDirection: pcs.flexDirection, gap: pcs.gap, padding: pcs.padding, height: pcs.height } : null,
    panelScroll: panel ? { scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight, scrollTop: panel.scrollTop } : null,
    inner: panel ? { innerHeight: panel.querySelector('.panel-inner')?.getBoundingClientRect().height ?? null } : null,
    rects, overlaps,
  };
})()`

const CHROME_CANDIDATES = [
  '/root/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome',
  '/root/.cache/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
]
const executablePath = CHROME_CANDIDATES.find(p => fs.existsSync(p))

const browser = await chromium.launch(executablePath ? { executablePath, args: ['--no-sandbox'] } : { args: ['--no-sandbox'] })
const server = createServer()
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const baseUrl = `http://127.0.0.1:${port}`

try {
  const page = await browser.newPage({ viewport: { width: VIEW_W, height: VIEW_H } })
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`${baseUrl}/brain-ui`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)

  const report = await page.evaluate(OVERLAP_PROBE)
  console.log(JSON.stringify(report, null, 2))

  const shot = path.join(root, 'build', `diag-l1-${VIEW_W}x${VIEW_H}.png`)
  fs.mkdirSync(path.dirname(shot), { recursive: true })
  await page.screenshot({ path: shot, fullPage: false })
  const l1 = await page.$('#panel-l1')
  if (l1) {
    await l1.screenshot({ path: path.join(root, 'build', `diag-l1-panel-${VIEW_W}x${VIEW_H}.png`) })
  }
  console.log('[shot]', shot)
  if (errors.length) console.error('[errors]', errors.join('\n'))
} finally {
  await browser.close()
  await new Promise(resolve => server.close(resolve))
}
