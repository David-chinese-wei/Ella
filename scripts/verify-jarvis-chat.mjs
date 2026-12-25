import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const chatHtml = path.join(root, 'src', 'ui', 'jarvis-chat', 'index.html')

function sendFile(res, filePath) {
  try {
    const stat = fs.statSync(filePath)
    let ct = 'text/plain; charset=utf-8'
    if (filePath.endsWith('.html')) ct = 'text/html; charset=utf-8'
    else if (filePath.endsWith('.js')) ct = 'text/javascript; charset=utf-8'
    else if (filePath.endsWith('.css')) ct = 'text/css; charset=utf-8'
    res.writeHead(200, { 'Content-Type': ct, 'Content-Length': stat.size })
    fs.createReadStream(filePath).pipe(res)
  } catch { res.writeHead(404); res.end('not found') }
}

const sseClients = new Set()
const posted = []
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (url.pathname === '/jarvis-chat' || url.pathname === '/jarvis-chat.html') {
    return sendFile(res, chatHtml)
  }
  // 粒子云 iframe 及其静态资源：直接映射到目录
  if (url.pathname.startsWith('/src/ui/jarvis-orb/')) {
    const rel = url.pathname.replace('/src/ui/jarvis-orb/', '')
    return sendFile(res, path.join(root, 'src', 'ui', 'jarvis-orb', rel))
  }
  if (url.pathname === '/conversations') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify([
      { id: 1, role: 'user', content: '你好 Ella' },
      { id: 2, role: 'jarvis', content: '你好！我是 Ella，很高兴见到你。' },
    ]))
  }
  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' })
    sseClients.add(res)
    req.on('close', () => sseClients.delete(res))
    return
  }
  if (url.pathname === '/message' && req.method === 'POST') {
    let raw = ''
    req.on('data', c => raw += c)
    req.on('end', () => {
      try { posted.push(JSON.parse(raw)) } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, conversation_id: 3 }))
      // 模拟流式回复
      setTimeout(() => {
        const evt = `id: ev-3\ndata: ${JSON.stringify({ type: 'message', data: { from: 'consciousness', content: '收到，这是粒子云窗口的回复。', conversation_id: 3 } })}\n\n`
        for (const c of sseClients) { try { c.write(evt) } catch {} }
      }, 400)
    })
    return
  }
  res.writeHead(404); res.end('nf')
})

await new Promise(r => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const base = `http://127.0.0.1:${port}`
const browser = await chromium.launch()
const ctx = await browser.newContext()
const page = await ctx.newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
await page.goto(`${base}/jarvis-chat`, { waitUntil: 'domcontentloaded' })

// 结构检查
const structure = await page.evaluate(() => ({
  hasOrbFrame: !!document.querySelector('#orb-frame'),
  orbSrc: document.querySelector('#orb-frame')?.getAttribute('src'),
  hasChat: !!document.querySelector('#chat'),
  hasInput: document.querySelector('#input')?.tagName,
  hasSend: !!document.querySelector('#send'),
  rows: document.querySelectorAll('#chat .msg').length,
}))
console.log('STRUCTURE', JSON.stringify(structure))

// 历史加载（SSE onopen 触发 loadHistory）
await page.waitForFunction(() => document.querySelectorAll('#chat .msg').length >= 2, null, { timeout: 5000 }).catch(() => {})
const afterHistory = await page.evaluate(() => document.querySelectorAll('#chat .msg').length)
console.log('AFTER_HISTORY', afterHistory)

// 输入框同步：设置草稿
await page.fill('#input', '跨窗口同步测试')
const draft = await page.evaluate(() => localStorage.getItem('ella_shared_input_draft'))
console.log('DRAFT_SYNC', JSON.stringify(draft))

// 发送消息
await page.fill('#input', '打开粒子云窗口测试')
await page.click('#send')
await page.waitForTimeout(900)
const result = await page.evaluate(() => ({
  posted: 0,
  bubbles: document.querySelectorAll('#chat .msg').length,
  lastText: [...document.querySelectorAll('#chat .msg .content')].pop()?.textContent,
  inputCleared: document.querySelector('#input').value === '',
}))
console.log('AFTER_SEND', JSON.stringify(result))
console.log('POSTED', JSON.stringify(posted))
console.log('PAGE_ERRORS', JSON.stringify(errors))

await page.screenshot({ path: path.join(root, 'build', 'verify-jarvis-chat.png') })
await browser.close()
server.close()
