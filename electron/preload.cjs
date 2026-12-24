// Bridge between the Electron main process and the web app.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("sidecarDesktop", {
  isDesktop: true,
  /** Capture the primary screen now; resolves to a JPEG data URL or null. */
  capture: () => ipcRenderer.invoke("sidecar:capture"),
  /** Subscribe to captures triggered by the global hotkey / tray menu. */
  onCapture: (callback) => {
    const listener = (_event, dataUrl) => callback(dataUrl);
    ipcRenderer.on("sidecar:capture", listener);
    return () => ipcRenderer.removeListener("sidecar:capture", listener);
  },
  /** Draw a temporary ring on the primary screen around a normalized box. */
  point: (focus, text, color) => ipcRenderer.send("sidecar:point", { focus, text, color }),
  /** Show the unread count in the tray tooltip (0 clears it). */
  setUnread: (count) => ipcRenderer.send("sidecar:unread", count),
  /** Tell the shell the interface language ("zh" | "en"): tray + notifications follow. */
  setLang: (lang) => ipcRenderer.send("sidecar:lang", lang),
});
