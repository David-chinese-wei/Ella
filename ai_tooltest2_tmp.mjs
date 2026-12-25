import pw from '/workspace/ella/node_modules/playwright-core/index.js'
const browser = await pw.chromium.connectOverCDP('http://127.0.0.1:9235')
const ctx = browser.contexts()[0]
let main=null,best=0
for(const p of ctx.pages()){const i=await p.evaluate(()=>({w:innerWidth,h:!!document.querySelector('#panel-l1')})).catch(()=>({w:0}));if(i.h&&i.w>best){best=i.w;main=p}}
main.setDefaultTimeout(20000)
await main.bringToFront().catch(()=>{})
const fetchEvents = async()=> (await main.evaluate(async()=> (await fetch('/events/history?path=all&limit=400')).json())).events||[]
const before = await fetchEvents(); const beforeMax = Math.max(...before.map(e=>e.id))
console.log('基线最大事件id:', beforeMax)

// 用例2：电脑键鼠控制截图（AI应调用 computer_control）
const cmd2 = '用你的电脑控制能力截一张当前桌面的屏幕截图，告诉我截图是否成功。'
console.log('\n[用例2] 发送:', cmd2)
await main.locator('#msg-input').fill(cmd2)
await main.locator('#send-btn').click()
let newToolCalls=[]
for(let i=0;i<24;i++){
  await main.waitForTimeout(3000)
  const evs=await fetchEvents()
  newToolCalls=evs.filter(e=>e.id>beforeMax && e.type==='tool_call')
  if(newToolCalls.some(e=>/computer/i.test(e.data?.name||'')) && evs.some(e=>e.id>beforeMax&&e.type==='stream_end')) break
}
console.log('用例2 新增tool_call:', newToolCalls.map(e=>`${e.data.name}(ok=${e.data.ok}) result=${String(e.data.result).slice(0,120)}`).join(' || ')||'(无)')
await main.screenshot({path:'/workspace/gui_test_e2e/32_tool_computer.png'})
console.log('截图已保存')
await browser.close()
