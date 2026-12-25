import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const brainHtml = path.join(root, 'brain-ui.html')
const brainRoot = path.join(root, 'src', 'ui', 'brain-ui')

function sendFile(res, f) {
  try {
    const s = fs.statSync(f)
    let ct = 'text/plain; charset=utf-8'
    if (f.endsWith('.html')) ct = 'text/html; charset=utf-8'
    else if (f.endsWith('.js')) ct = 'text/javascript; charset=utf-8'
    else if (f.endsWith('.css')) ct = 'text/css; charset=utf-8'
    else if (f.endsWith('.png')) ct = 'image/png'
    res.writeHead(200, { 'Content-Type': ct, 'Content-Length': s.size })
    fs.createReadStream(f).pipe(res)
  } catch { res.writeHead(404); res.end('nf') }
}
const staged = []
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/brain-ui' || u.pathname === '/') return sendFile(res, brainHtml)
  if (u.pathname.startsWith('/src/ui/brain-ui/')) return sendFile(res, path.join(brainRoot, u.pathname.replace('/src/ui/brain-ui/', '')))
  if (u.pathname === '/conversations') { res.writeHead(200, {'Content-Type':'application/json'}); return res.end('[]') }
  if (u.pathname === '/events') { res.writeHead(200,{'Content-Type':'text/event-stream'}); return req.on('close',()=>{}) }
  if (u.pathname === '/settings') { res.writeHead(200,{'Content-Type':'application/json'}); return res.end('{}') }
  if (u.pathname === '/message/resources' && req.method === 'POST') {
    let raw=''; req.on('data',c=>raw+=c); req.on('end',()=>{ try{staged.push(JSON.parse(raw))}catch{}; res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({ok:true,conversation_id:1})) })
    return
  }
  res.writeHead(404); res.end('nf')
})
await new Promise(r => server.listen(0,'127.0.0.1',r))
const port = server.address().port
const browser = await chromium.launch()
const ctx = await browser.newContext()
await ctx.addInitScript(() => {
  window.ella = { isElectron:true, platform:'darwin', getZoomFactor:()=>1, setZoomFactor:()=>{},
    browserEmbed:{update:()=>Promise.resolve({ok:true}),hide:()=>Promise.resolve({ok:true}),getState:()=>Promise.resolve({visible:false})} }
})
const page = await ctx.newPage()
const errors=[]; page.on('pageerror',e=>errors.push(String(e)))
const errs=[];page.on('pageerror',e=>{errs.push(String(e));console.log('PAGEERR',String(e).slice(0,300))});page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE_ERR',m.text().slice(0,200))})
await page.goto(`http://127.0.0.1:${port}/brain-ui`,{waitUntil:'domcontentloaded'})
await page.waitForTimeout(2500)
console.log('DBG errs=',errs.length,'bodyLen=',await page.evaluate(()=>document.body.innerHTML.length),'hasInput=',await page.evaluate(()=>!!document.getElementById('msg-input')))
console.log('INIT overlay=', await page.evaluate(()=>!!document.getElementById('chat-drop-overlay')))

// 用 DataTransfer 模拟文件拖拽
async function dragFile(types=['Files'], files=[]) {
  return page.evaluate(({files}) => {
    const dt = new DataTransfer()
    if (files) dt.items.add(new File(['x'],'a.txt',{type:'text/plain'}))
    window.dispatchEvent(new DragEvent('dragenter',{bubbles:true,cancelable:true,dataTransfer:dt}))
    return { overlayShown: document.getElementById('chat-drop-overlay')?.hidden === false }
  }, {files: files.length>0})
}

// 场景1：dragenter 带 Files → 遮罩出现
const s1 = await dragFile(['Files'])
console.log('S1_dragenter_shows_overlay', JSON.stringify(s1))

// 场景2：dragleave 时 types 为空（闩锁兜底）→ 遮罩消失
const s2 = await page.evaluate(() => {
  const ev = new Event('dragleave',{bubbles:true,cancelable:true})
  Object.defineProperty(ev,'dataTransfer',{value:{types:[],files:[]}})
  window.dispatchEvent(ev)
  return { overlayHidden: document.getElementById('chat-drop-overlay')?.hidden }
})
console.log('S2_dragleave_empty_types_hides_overlay', JSON.stringify(s2))

// 场景3：dragenter 后再 dragover 刷新看门狗，1.7s 无 dragover 后自动隐藏
await dragFile(['Files'])
await page.waitForTimeout(1800)
const s3 = await page.evaluate(()=>({ overlayHidden: document.getElementById('chat-drop-overlay')?.hidden }))
console.log('S3_watchdog_hides_overlay', JSON.stringify(s3))

// 场景4：真实 drop 文件 → 触发 stageDroppedResourceFiles（POST /message/resources）
const s4 = await page.evaluate(() => {
  const file = new File(['hello'], 'test.txt', {type:'text/plain'})
  const mk = (name) => { const ev=new Event(name,{bubbles:true,cancelable:true}); Object.defineProperty(ev,'dataTransfer',{value:{types:['Files'],files:[file],dropEffect:'none'}}); return ev }
  window.dispatchEvent(mk('dragenter'))
  window.dispatchEvent(mk('drop'))
  return { overlayHidden: document.getElementById('chat-drop-overlay')?.hidden }
})
await page.waitForTimeout(500)
console.log('S4_drop_stages_files', JSON.stringify(s4), 'staged=', staged.length)
console.log('PAGE_ERRORS', JSON.stringify(errors))

await browser.close(); server.close()
