/* 独立纯粒子云全屏展示窗口 preload：
 * - close(): 关闭展示窗口
 * - onControl(handler): 接收主进程下发的 AI 控制指令（造型/文字/颜色/状态/复位）
 * - Esc: 退出全屏；再按一次关闭窗口
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('particleStage', {
  close: () => ipcRenderer.send('particle-stage:close'),
  exit: () => ipcRenderer.send('particle-stage:exit'),
  onControl: (handler) => {
    ipcRenderer.on('particle-stage:control', (_e, data) => {
      try { handler(data) } catch (_) {}
    })
  },
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    ipcRenderer.send('particle-stage:exit')
  }
})
