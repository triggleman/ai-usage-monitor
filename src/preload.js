const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("headroom", {
  state: () => ipcRenderer.invoke("state"),
  onState: (fn) => ipcRenderer.on("state", (_, s) => fn(s)),
  refresh: () => ipcRenderer.invoke("refresh"),
  set: (patch) => ipcRenderer.invoke("settings:set", patch),
  setKey: (name, value) => ipcRenderer.invoke("key:set", name, value),
  connect: (id) => ipcRenderer.invoke("web:connect", id),
  disconnect: (id) => ipcRenderer.invoke("web:disconnect", id),
  open: (what) => ipcRenderer.invoke("open", what),
  openSettings: () => ipcRenderer.invoke("open:settings"),
  togglePanel: () => ipcRenderer.invoke("panel:toggle"),
  hidePanel: () => ipcRenderer.invoke("panel:hide"),
  panelSize: (h) => ipcRenderer.invoke("panel:size", h),
  stripSize: (w) => ipcRenderer.invoke("strip:size", w),
  stripDrag: (dx, done) => ipcRenderer.invoke("strip:drag", dx, done),
  diagnostics: () => ipcRenderer.invoke("diagnostics"),
  pickIcon: (id) => ipcRenderer.invoke("icon:pick", id),
  clearIcon: (id) => ipcRenderer.invoke("icon:clear", id),
  stripMenu: () => ipcRenderer.invoke("strip:menu"),
});
