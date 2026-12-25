import pw from '/workspace/ella/node_modules/playwright-core/index.js'
const browser = await pw.chromium.connectOverCDP('http://127.0.0.1:9235')
const ctx = browser.contexts()[0]
let main=null,best=0
for(const p of ctx.pages()){const i=await p.evaluate(()=>({w:innerWidth,h:!!document.querySelector('#panel-l1')})).catch(()=>({w:0}));if(i.h&&i.w>best){best=i.w;main=p}}
main.setDefaultTimeout(20000)
await main.bringToFront().catch(()=>{})
const orb = main.frames().find(f=>String(f.url()).includes('jarvis-orb'))
const shape = async()=> orb ? await orb.evaluate(()=>{
  const s=window.PRESETS;
  if(!s) return 'noPRESETS';
  const c = typeof s.current==='function'? s.current(): s.current;
  const sel=document.querySelector('select');
  return JSON.stringify({current:c, sel:sel?.value});
}).catch(e=>'err:'+e.message) : 'noOrb'

const fetchEvents = async()=> {
  const r = await main.evaluate(async()=> (await fetch('/events/history?path=all&limit=300')).json())
  return r.events||[]
}
const before = await fetchEvents()
const beforeMax = Math.max(...before.map(e=>e.id))
console.log('基线最大事件id:', beforeMax)
console.log('造型(before):', await shape())

// 测试用例1：粒子云切换（口语→AI应调用 particle_control）
const cmd1 = '请把左栏的粒子云切换成星系（galaxy）造型，做完简短告诉我。'
console.log('\n[用例1] 发送:', cmd1)
await main.locator('#msg-input').fill(cmd1)
await main.locator('#send-btn').click()

let newToolCalls=[], done=false
for(let i=0;i<24;i++){  // 最多 ~72s
  await main.waitForTimeout(3000)
  const evs = await fetchEvents()
  newToolCalls = evs.filter(e=>e.id>beforeMax && e.type==='tool_call')
  const streams = evs.filter(e=>e.id>beforeMax && e.type==='stream_end')
  if(newToolCalls.some(e=>/particle/i.test(e.data?.name||'')) && streams.length>0){ done=true; break }
}
console.log('用例1 新增tool_call:', newToolCalls.map(e=>`${e.data.name}(ok=${e.data.ok}) args=${JSON.stringify(e.data.args).slice(0,80)}`).join(' || ')||'(无)')
console.log('造型(after):', await shape())
await main.screenshot({path:'/workspace/gui_test_e2e/31_tool_particle.png'})
console.log('截图已保存; done=',done)
await browser.close()
