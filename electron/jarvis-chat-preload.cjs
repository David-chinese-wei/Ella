/* 粒子云辅助窗口 preload：仅暴露必要的桥接，保持 contextIsolation。
 * - close(): 关闭窗口
 * - onControl(handler): 接收主进程下发的 AI 控制指令（造型/缩放/音乐/透明度等）
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('jarvisChat', {
  close: () => ipcRenderer.send('jarvis-chat:close'),
  minimize: () => ipcRenderer.send('jarvis-chat:minimize'),
  onControl: (handler) => {
    ipcRenderer.on('jarvis-chat:control', (_e, data) => {
      try { handler(data) } catch (_) {}
    })
  },
})
