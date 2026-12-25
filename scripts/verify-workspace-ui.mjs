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
  // console.log('SERVE', f)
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
function json(res, body) { res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify(body)) }

let workspaces = [
  { id:1, name:'默认空间', cwd:'', active:true },
  { id:2, name:'项目A', cwd:'/tmp/projA', active:false },
]
let activeId = 0
function readBody(req){return new Promise(r=>{let b='';req.on('data',c=>b+=c);req.on('end',()=>{try{r(JSON.parse(b||'{}'))}catch{r({})}})})}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x')
  if (u.pathname.endsWith('.js') || u.pathname.endsWith('.css')) { /* track */ }
  if (u.pathname === '/brain-ui' || u.pathname === '/') return sendFile(res, brainHtml)
  if (u.pathname.startsWith('/src/ui/brain-ui/')) return sendFile(res, path.join(brainRoot, u.pathname.replace('/src/ui/brain-ui/','')))
  if (u.pathname.startsWith('/src/ui/scene-shell/')) return sendFile(res, path.join(root,'src','ui','scene-shell', u.pathname.replace('/src/ui/scene-shell/','')))
  if (u.pathname === '/vendor/d3/d3.min.js') return sendFile(res, path.join(root,'node_modules','d3','dist','d3.min.js'))
  if (u.pathname === '/site-assets/icon.png' || u.pathname === '/site-assets/browser-preview.png') return sendFile(res, path.join(root,'build','icon.png'))
  if (u.pathname === '/conversations') return json(res, [])
  if (u.pathname === '/events') { res.writeHead(200,{'Content-Type':'text/event-stream'}); return req.on('close',()=>{}) }
  if (u.pathname === '/settings') return json(res, {})
  if (u.pathname === '/agent-profile') return json(res, {name:'Ella'})
  if (u.pathname.startsWith('/src/ui/jarvis-orb/')) { res.writeHead(404); return res.end('nf') }
  if (u.pathname === '/workspaces' && req.method === 'GET') {
    return json(res, { ok:true, workspaces: workspaces.map(w=>({...w, active:(w.id===activeId)||(!activeId&&w.id===1)})), activeId, active: activeId?workspaces.find(w=>w.id===activeId):workspaces[0] })
  }
  if (u.pathname === '/workspaces/activate' && req.method === 'POST') {
    const body = await readBody(req); activeId = Number(body.id)||0
    return json(res, { ok:true, activeId })
  }
  if (u.pathname === '/workspaces/delete' && req.method === 'POST') {
    const body = await readBody(req); workspaces = workspaces.filter(w=>w.id!==Number(body.id)); return json(res,{ok:true})
  }
  if (u.pathname === '/workspaces' && req.method === 'POST') {
    const body = await readBody(req); const ws={id:Date.now(),name:body.name,cwd:body.cwd||'',active:false}; workspaces.push(ws); return json(res,{ok:true,workspace:ws})
  }
  console.log('404', req.url); res.writeHead(404); res.end('nf')
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const port = server.address().port
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport:{width:1280,height:840} })
await ctx.addInitScript(() => { window.ella = {isElectron:true,platform:'darwin',getZoomFactor:()=>1,setZoomFactor:()=>{},pickWorkspaceFolder:()=>Promise.resolve({canceled:true}),browserEmbed:{update:()=>Promise.resolve({ok:true}),hide:()=>Promise.resolve({ok:true}),getState:()=>Promise.resolve({visible:false})}} })
const page = await ctx.newPage()
const errors=[]; page.on('pageerror',e=>{errors.push(String(e));console.log('PAGEERR',String(e).slice(0,300))}); page.on('console',m=>{if(m.type()==='error')console.log('CERR',m.text().slice(0,200))})
await page.goto(`http://127.0.0.1:${port}/brain-ui`,{waitUntil:'domcontentloaded'})
await page.waitForTimeout(2000)
console.log('BODY_LEN', await page.evaluate(()=>document.body.innerHTML.length))
await page.waitForFunction(()=>!!document.getElementById('workspace-chip'),null,{timeout:8000}).catch(()=>{})

const chipText = await page.evaluate(()=>document.getElementById('workspace-chip-name')?.textContent)
console.log('CHIP_INIT', JSON.stringify(chipText))

await page.click('#workspace-chip')
await page.waitForTimeout(200)
const popItems = await page.evaluate(()=>({
  visible: !document.getElementById('workspace-popover')?.hidden,
  items: [...document.querySelectorAll('.ws-item .ws-name')].map(e=>e.textContent),
}))
console.log('POPOVER', JSON.stringify(popItems))

// 切换到项目A
await page.evaluate(()=>{const el=[...document.querySelectorAll('.ws-item')].find(e=>e.textContent.includes('项目A'));el?.click()})
await page.waitForTimeout(300)
const afterSwitch = await page.evaluate(()=>({ chip: document.getElementById('workspace-chip-name')?.textContent, activeId: window.__activeId }))
console.log('AFTER_SWITCH', JSON.stringify(afterSwitch), 'serverActiveId=', activeId)
console.log('PAGE_ERRORS', JSON.stringify(errors))
await page.screenshot({path:path.join(root,'build','verify-workspace-ui.png')})
await browser.close(); server.close()
