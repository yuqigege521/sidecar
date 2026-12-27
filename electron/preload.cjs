// Bridge between the Electron main process and the web app.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("sidecarDesktop", {
  isDesktop: true,
  /** Capture the primary screen now; resolves to a JPEG data URL or null. */
  capture: (displayId) => ipcRenderer.invoke("sidecar:capture", displayId),
  /** List physical displays with the bounds used to point a normalized focus. */
  getDisplays: () => ipcRenderer.invoke("sidecar:displays"),
  /** Select the display used for captures and the clickable pointer overlay. */
  setDisplay: (displayId) => ipcRenderer.invoke("sidecar:display", displayId),
  /** Subscribe to captures triggered by the global hotkey / tray menu. */
  onCapture: (callback) => {
    const listener = (_event, dataUrl) => callback(dataUrl);
    ipcRenderer.on("sidecar:capture", listener);
    return () => ipcRenderer.removeListener("sidecar:capture", listener);
  },
  /** Draw a temporary ring on the primary screen around a normalized box. */
  point: (focus, text, color, displayId) => ipcRenderer.send("sidecar:point", { focus, text, color, displayId }),
  /** Show the unread count in the tray tooltip (0 clears it). */
  setUnread: (count) => ipcRenderer.send("sidecar:unread", count),
  /** Read-only OS language preferences used when the user has not chosen manually. */
  getSystemLanguages: () => ipcRenderer.sendSync("sidecar:system-languages"),
  /** Tell the shell the interface language ("zh" | "en"): tray + notifications follow. */
  setLang: (lang) => ipcRenderer.send("sidecar:lang", lang),
});
