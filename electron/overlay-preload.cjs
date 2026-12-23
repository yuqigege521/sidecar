// Preload for the transparent pointer overlay window.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("sidecarPointer", {
  /** Receive a normalized box to point at: { rect: {x,y,w,h} in DIP, text }. */
  onPoint: (callback) => {
    ipcRenderer.on("pointer:show", (_event, payload) => callback(payload));
  },
});
