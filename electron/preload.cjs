const { contextBridge, ipcRenderer, webFrame } = require('electron')

contextBridge.exposeInMainWorld('ella', {
  platform: process.platform,
  isElectron: true,
  getVersion: () => ipcRenderer.invoke('app:get-version'),
  openMicrophoneSettings: () => ipcRenderer.invoke('voice:open-microphone-settings'),
  setUiLanguage: (locale) => ipcRenderer.invoke('ui:set-language', locale),
  checkForUpdates: () => ipcRenderer.invoke('updater:check-for-updates'),
  openReleasePage: (url) => ipcRenderer.invoke('updater:open-release-page', url),
  startDownload: (url) => ipcRenderer.invoke('updater:start-download', url),
  quitAndInstall: (url) => ipcRenderer.invoke('updater:quit-and-install', url),
  getLatestSystemScreenshot: (options) => ipcRenderer.invoke('system-screenshot:get-latest', options || {}),
  getStartupProgress: () => ipcRenderer.invoke('startup:get-progress'),
  onStartupProgress: (handler) => {
    if (typeof handler !== 'function') return () => {}
    const listener = (_event, payload) => handler(payload)
    ipcRenderer.on('startup:progress', listener)
    return () => ipcRenderer.removeListener('startup:progress', listener)
  },
  getZoomFactor: () => webFrame.getZoomFactor(),
  setZoomFactor: (factor) => webFrame.setZoomFactor(factor),
  isFullScreen: () => ipcRenderer.invoke('window:is-full-screen'),
  onFullScreenChange: (handler) => {
    if (typeof handler !== 'function') return () => {}
    const listener = (_event, fullscreen) => handler(Boolean(fullscreen))
    ipcRenderer.on('window:fullscreen-changed', listener)
    return () => ipcRenderer.removeListener('window:fullscreen-changed', listener)
  },
  setTitleBarTheme: (theme) => ipcRenderer.invoke('window:set-title-bar-theme', theme),
  // 外部粒子云对话窗口：与命令处理窗口同款外部调用
  openJarvisChat: () => ipcRenderer.send('jarvis-chat:open'),
  // 独立文件查看器窗口（与命令运行窗口同款避让原则）
  openFileViewer: (payload) => ipcRenderer.send('file-viewer:open', payload || {}),
  closeFileViewer: () => ipcRenderer.send('file-viewer:close'),
  // 右侧工具栏 / 加号菜单：按 kind 打开对应独立窗口
  openRail: (payload) => ipcRenderer.send('ella-rail:open', payload || {}),
  // 电脑控制悬浮窗（Codex 式）：置顶常驻小窗
  openComputerControl: () => ipcRenderer.send('computer-control:open'),
  // Ella 内置浏览器（WebContentsView + CDP）
  openBuiltinBrowser: (url = '') => ipcRenderer.invoke('browser-embed:update', {
    visible: true,
    mode: 'window',
    interactive: true,
    ...(url ? { url } : {}),
  }),
  closeBuiltinBrowser: () => ipcRenderer.invoke('browser-embed:hide'),
  // 工作空间：选择文件夹作为任务工作目录
  pickWorkspaceFolder: () => ipcRenderer.invoke('workspace:pick-folder'),
  // 窗口形状（最大化/全屏）变化：用于在最大化时去掉窗口圆角，避免屏幕四角露透明缺口
  onWindowShapeChange: (handler) => {
    if (typeof handler !== 'function') return () => {}
    const listener = (_event, payload) => handler(payload || {})
    ipcRenderer.on('window:shape-changed', listener)
    return () => ipcRenderer.removeListener('window:shape-changed', listener)
  },
  onUpdaterStatus: (handler) => {
    if (typeof handler !== 'function') return () => {}
    const listener = (_event, payload) => handler(payload)
    ipcRenderer.on('updater:status', listener)
    return () => ipcRenderer.removeListener('updater:status', listener)
  },
  // 语音唤醒:命中「Ella」由主进程经 wake:hit 通知本渲染层(唤醒会话编排见 voice-wake.js);
  // 悬浮球窗口由本渲染层经下列命令驱动(主进程转发给球窗)。
  wake: {
    onHit: (handler) => {
      if (typeof handler !== 'function') return () => {}
      const listener = () => handler()
      ipcRenderer.on('wake:hit', listener)
      return () => ipcRenderer.removeListener('wake:hit', listener)
    },
    orbEnter: () => ipcRenderer.send('wake:orb-enter'),
    orbFrame: (payload) => ipcRenderer.send('wake:orb-frame', payload),
    orbText: (payload) => ipcRenderer.send('wake:orb-text', payload),
    orbExit: () => ipcRenderer.send('wake:orb-exit'),
  },
})
