/* 验证液态玻璃分段切换：加载真实 brain-ui，检查滑块注入/点击跟随/拖动吸附 */
import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const brainUiRoot = path.join(root, 'src', 'ui', 'brain-ui')
const sceneRoot = path.join(root, 'src', 'ui', 'scene-shell')

function contentTypeFor(p) {
  const ext = path.extname(p).toLowerCase()
  return ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.png': 'image/png',
    '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[ext] || 'text/plain; charset=utf-8'
}
function sendFile(res, file) {
  try { const body = fs.readFileSync(file); res.writeHead(200, { 'Content-Type': contentTypeFor(file) }); res.end(body) }
  catch { res.writeHead(404); res.end('not found') }
}
function sendJson(res, body) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)) }
function isInside(base, target) { return target.startsWith(base) }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1'); const p = url.pathname
  if (p === '/' || p === '/index.html' || p === '/brain-ui' || p === '/brain-ui.html') return sendFile(res, path.join(root, 'index.html'))
  if (p === '/vendor/d3/d3.min.js') return sendFile(res, path.join(root, 'node_modules', 'd3', 'dist', 'd3.min.js'))
  if (p === '/activation-status') return sendJson(res, { activated: true })
  if (p === '/agent-profile') return sendJson(res, { name: 'Ella' })
  if (p.startsWith('/src/ui/brain-ui/')) {
    const rel = decodeURIComponent(p.slice('/src/ui/brain-ui/'.length)); const asset = path.resolve(brainUiRoot, rel)
    return isInside(brainUiRoot, asset) ? sendFile(res, asset) : (res.writeHead(403), res.end())
  }
  if (p.startsWith('/src/ui/scene-shell/')) {
    const rel = decodeURIComponent(p.slice('/src/ui/scene-shell/'.length)); const asset = path.resolve(sceneRoot, rel)
    return isInside(sceneRoot, asset) ? sendFile(res, asset) : (res.writeHead(403), res.end())
  }
  sendJson(res, { ok: true, traces: [], tools: [], models: [], data: [] })
})

const port = await new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)))
const base = `http://127.0.0.1:${port}`

const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
await page.addInitScript(() => {
  localStorage.setItem('ella-ui-language', 'zh-CN')
  localStorage.setItem('ella-memory-graph-enabled', 'false')
  const noop = () => {}, asyncNoop = async () => ({})
  window.ella = {
    setTitleBarTheme: noop, setUiLanguage: noop, getZoomFactor: async () => 1,
    onFullScreenChange: noop, isFullScreen: async () => false,
    invoke: asyncNoop, send: noop, getConfig: asyncNoop, setConfig: asyncNoop,
  }
})
const errors = []
page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message))
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1800)

const out = {}

// 强制显示设置浮层与主题切换器，便于可见性测试/截图
await page.evaluate(() => {
  const ov=document.querySelector('.settings-overlay')
  if(ov){ ov.hidden=false; ov.style.display='flex'; ov.style.visibility='visible' }
  const sw=document.querySelector('.theme-switcher')
  if(sw){ sw.classList.add('visible'); sw.style.opacity='1' }
})
await page.waitForTimeout(400)

out.themeInjected = await page.evaluate(() => {
  const c = document.querySelector('.theme-switcher')
  if (!c) return { found: false }
  const active = c.querySelector('.theme-dot.active') || c.querySelector('.theme-dot')
  const wrap = c.querySelector(':scope > .lg-ring-wrap')
  return {
    found: true, hasSeg: c.classList.contains('lg-seg'),
    fill: !!c.querySelector(':scope > .lg-fill-wrap'),
    ring: !!wrap, items: c.querySelectorAll('.theme-dot.lg-seg-item').length,
    textZ: active ? getComputedStyle(active).zIndex : null,
    ringZ: wrap ? getComputedStyle(wrap).zIndex : null,
    maskComposite: (() => { const a = getComputedStyle(c.querySelector('.lg-ring'), '::after'); return a.maskComposite || a.webkitMaskComposite })(),
  }
})

out.clickFollow = await page.evaluate(async () => {
  const c = document.querySelector('.theme-switcher')
  const dots = [...c.querySelectorAll('.theme-dot')]
  dots[4].click()
  await new Promise(r => setTimeout(r, 700))
  const active = c.querySelector('.theme-dot.active')
  const wrap = c.querySelector(':scope > .lg-ring-wrap')
  const aw = active.getBoundingClientRect(), ww = wrap.getBoundingClientRect()
  return { activeT: active.getAttribute('data-t'), theme: document.body.dataset.theme,
    activeX: Math.round(aw.x), sliderX: Math.round(ww.x), aligned: Math.abs(aw.x - ww.x) < 4 }
})

out.drag = await page.evaluate(async () => {
  const c = document.querySelector('.theme-switcher')
  const ring = c.querySelector('.lg-ring')
  const dots = [...c.querySelectorAll('.theme-dot')]
  const rb = ring.getBoundingClientRect(), fb = dots[0].getBoundingClientRect()
  const sy = rb.y + rb.height / 2
  ring.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: rb.x + rb.width / 2, clientY: sy, pointerId: 1 }))
  const start = rb.x + rb.width / 2, end = fb.x + fb.width / 2
  for (let i = 1; i <= 12; i++) { window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: start + (end - start) * i / 12, clientY: sy, pointerId: 1 })); await new Promise(r=>setTimeout(r,25)) }
  await new Promise(r=>setTimeout(r,120))
  const midTransform = getComputedStyle(ring).transform;;
  const dbg = (()=>{ const r=c.querySelector('.lg-ring');
    let rules=[]; for(const ss of document.styleSheets){ try{ for(const rule of ss.cssRules){ if(rule.selectorText&&rule.selectorText.includes('dragging')) rules.push(rule.cssText.slice(0,160)) } }catch(e){} }
    return { rules, hasThemeRule: [...document.styleSheets].some(ss=>{try{return [...ss.cssRules].some(x=>x.selectorText&&x.selectorText.includes('.lg-ring.dragging'))}catch(e){return false}}) } })()
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: end, clientY: sy, pointerId: 1 }))
  await new Promise(r => setTimeout(r, 700))
  const active = c.querySelector('.theme-dot.active')
  return { midTransform, activeT: active && active.getAttribute('data-t'), theme: document.body.dataset.theme }
})

out.docsInjected = await page.evaluate(() => {
  const c = document.querySelector('.dp-tabs')
  if (!c) return { found: false }
  return { found: true, hasSeg: c.classList.contains('lg-seg'),
    fill: !!c.querySelector(':scope > .lg-fill-wrap'), ring: !!c.querySelector(':scope > .lg-ring-wrap') }
})

out.shot = await page.evaluate(() => {
  const c = document.querySelector('.theme-switcher')
  if (!c) return false
  c.classList.add('visible')
  Object.assign(c.style, { opacity: '1', transform: 'none' })
  return true
})
await page.waitForTimeout(400)
try {
  const cb = await page.locator('.theme-switcher').boundingBox()
  if (cb) await page.screenshot({ path: '/workspace/Ella演示视频/Ella应用_液态玻璃切换_验证.png',
    clip: { x: Math.max(0, cb.x - 40), y: Math.max(0, cb.y - 40), width: cb.width + 80, height: cb.height + 80 } })
} catch (e) { out.shotError = String(e).slice(0, 160) }

// 说明页 Tab 点击联动（动态控件）
out.docsTabClick = await page.evaluate(async () => {
  const c = document.querySelector('.dp-tabs')
  if(!c) return {found:false}
  const tabs=[...c.querySelectorAll('.dp-tab')]
  if(tabs.length<2) return {found:true, tabs:tabs.length, note:'too few tabs'}
  const before=c.querySelector('.dp-tab-active')?.textContent?.trim()
  tabs[tabs.length-1].click()
  await new Promise(r=>setTimeout(r,600))
  const active=c.querySelector('.dp-tab-active')
  return {found:true, tabs:tabs.length, before, after:active?.textContent?.trim(),
    fillW:c.querySelector(':scope > .lg-fill-wrap')?.style.width,
    activeW:active?active.offsetWidth:0}
})

// lg-off 关闭开关
out.lgOff = await page.evaluate(async () => {
  document.body.classList.add('lg-off')
  await new Promise(r=>setTimeout(r,100))
  const w=document.querySelector('.theme-switcher .lg-ring-wrap')
  const disp=w?getComputedStyle(w).display:null
  document.body.classList.remove('lg-off')
  return { ringDisplayWhenOff: disp }
})

out.errors = errors.slice(0, 8)
console.log(JSON.stringify(out, null, 2))
await browser.close(); server.close()
