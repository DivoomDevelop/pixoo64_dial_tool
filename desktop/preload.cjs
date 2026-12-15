const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pixoo64", {
  updates: {
    getState: () => ipcRenderer.invoke("pixoo64:update-getState"),
    check: () => ipcRenderer.invoke("pixoo64:update-check"),
    apply: () => ipcRenderer.invoke("pixoo64:update-apply"),
    install: () => ipcRenderer.invoke("pixoo64:update-install"),
    onState(callback) { ipcRenderer.on("pixoo64:update-state", (_, state) => callback(state)); }
  },
  discover: () => ipcRenderer.invoke("pixoo64:discover"),
  onlineClocks: (deviceId) => ipcRenderer.invoke("pixoo64:online-clocks", deviceId),
  deleteWatchface: (deviceId, clockId) => ipcRenderer.invoke("pixoo64:delete-watchface", deviceId, clockId),
  reviewHistory: (deviceId, clockId) => ipcRenderer.invoke("pixoo64:review-history", deviceId, clockId),
  uploadWatchface: (deviceId, draft, options) => ipcRenderer.invoke("pixoo64:upload-watchface", deviceId, draft, options),
  selectClock: (address, hardware, token, clockId, onlyIfCurrent) =>
    ipcRenderer.invoke("pixoo64:select-clock", address, hardware, token, clockId, onlyIfCurrent),
  sendPreview: (address, pixels, hardware, token) => ipcRenderer.invoke("pixoo64:send-preview", address, pixels, hardware, token)
});
