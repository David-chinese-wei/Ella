const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ellaVirtualCursor', {
  onUpdate(handler) {
    if (typeof handler !== 'function') return () => {}
    const listener = (_event, list) => handler(list)
    ipcRenderer.on('virtual-cursor:update', listener)
    return () => ipcRenderer.removeListener('virtual-cursor:update', listener)
  },
})
