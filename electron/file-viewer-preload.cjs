const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ella', {
  isElectron: true,
  // 文件面板的加号菜单：真正可打开新窗口 / 选择本地文件 / 新建窗口
  openRail: (payload) => ipcRenderer.send('ella-rail:open', payload || {}),
  openFileViewer: (payload) => ipcRenderer.send('file-viewer:open', payload || {}),
  pickFile: () => ipcRenderer.invoke('file-viewer:pick-file'),
  getVersion: () => ipcRenderer.invoke('app:get-version'),
})
