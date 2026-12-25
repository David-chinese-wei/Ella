const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ellaControlOverlay', {
  onShow: (handler) => ipcRenderer.on('control-overlay:show', () => handler()),
  onHide: (handler) => ipcRenderer.on('control-overlay:hide', () => handler()),
  emergencyStop: () => ipcRenderer.send('control-overlay:emergency-stop'),
})
