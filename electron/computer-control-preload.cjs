const { contextBridge, ipcRenderer } = require('electron')

// 电脑控制悬浮窗：与主进程通信的桥。
// 渲染进程只做展示与输入，实际的 MCP 调用全部在主进程侧完成。
contextBridge.exposeInMainWorld('ellaComputerControl', {
  // 通知主进程：窗口已就绪，请下发初始状态
  ready: () => ipcRenderer.send('computer-control:ready'),
  // 下发一条自然语言指令（例如"把计算器打开"）
  send: (text) => ipcRenderer.send('computer-control:send', { text: String(text || '') }),
  // 抓一帧屏幕
  observe: () => ipcRenderer.send('computer-control:observe'),
  // 在真实桌面上执行一个键鼠动作（点击预览图时用）
  action: (payload) => ipcRenderer.send('computer-control:action', payload || {}),
  // 紧急停止当前任务
  stop: () => ipcRenderer.send('computer-control:stop'),
  // 关闭悬浮窗
  close: () => ipcRenderer.send('computer-control:close'),
  // 请求按内容重新调整窗口尺寸
  requestResize: () => ipcRenderer.send('computer-control:request-resize'),
  // 迷你化到屏幕右上角 / 从迷你态展开
  mini: () => ipcRenderer.send('computer-control:mini'),
  expand: () => ipcRenderer.send('computer-control:expand'),

  // 主进程 → 渲染进程
  onState: (handler) => {
    ipcRenderer.on('computer-control:state', (_e, data) => handler(data))
  },
  onLog: (handler) => {
    ipcRenderer.on('computer-control:log', (_e, line) => handler(line))
  },
  onMode: (handler) => {
    ipcRenderer.on('computer-control:mode', (_e, mode) => handler(mode))
  },
})
