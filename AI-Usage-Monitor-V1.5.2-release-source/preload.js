const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("monitor", {
  theme: () => ipcRenderer.invoke("theme"),
  displays: () => ipcRenderer.invoke("displays"),
  syncStatus: () => ipcRenderer.invoke("sync-status"),
  load: () => ipcRenderer.invoke("load"),
  save: (s) => ipcRenderer.invoke("save", s),
  mode: (v) => ipcRenderer.invoke("mode", v),
  notify: (v) => ipcRenderer.invoke("notify", v),
  lock: (v) => ipcRenderer.invoke("lock", v),
  through: (v) => ipcRenderer.invoke("through", v),
  snap: () => ipcRenderer.invoke("snap"),
  hide: () => ipcRenderer.invoke("hide"),
  provider: (id) => ipcRenderer.invoke("provider", id),
  scan: () => ipcRenderer.invoke("scan"),
});
