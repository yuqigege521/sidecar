// Sidecar 旁白 — Electron tray shell.
//
// The window is the same web app that runs at https://outgoing-mouse-31.convex.site
// (same Convex backend), wrapped with desktop super-powers:
//   * tray icon + show/hide window
//   * global hotkey Ctrl+Shift+Space: capture the screen and hand it to the agent
//   * screen capture via desktopCapturer (no browser screen-picker dialog)
//
// Run:      npm run electron            (loads the live convex.site app)
//           npm run electron:dev        (loads http://127.0.0.1:5173)
//           npm run electron:smoke      (load, capture one frame, print, exit)

const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  desktopCapturer,
  nativeImage,
  session,
  screen,
  ipcMain,
  Notification,
  shell,
} = require("electron");
const path = require("node:path");

const DEV = process.argv.includes("--dev");
const SMOKE = process.argv.includes("--smoke");
// Started by the OS login item: stay in the tray, don't pop the window.
const START_HIDDEN = process.argv.includes("--hidden");
const APP_URL =
  process.env.SIDECAR_URL ||
  (DEV ? "http://127.0.0.1:5173/" : "https://outgoing-mouse-31.convex.site/");
const ICON_PATH = path.join(__dirname, "icon.png");
const HOTKEY_CAPTURE = "CommandOrControl+Shift+Space";
const HOTKEY_TOGGLE = "CommandOrControl+Shift+M";

let win = null;
let tray = null;
let quitting = false;

/** Capture the primary screen as a JPEG data URL (no picker dialog). */
async function captureScreen() {
  const display = screen.getPrimaryDisplay();
  const { width, height } = display.size;
  const maxEdge = 1600;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.max(64, Math.round(width * scale)),
      height: Math.max(64, Math.round(height * scale)),
    },
  });
  if (!sources.length) return null;
  const primary =
    sources.find((s) => String(s.display_id) === String(display.id)) ?? sources[0];
  const jpeg = primary.thumbnail.toJPEG(85);
  if (!jpeg || jpeg.length === 0) return null;
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

/** Global hotkey path: capture → push to the renderer (which uploads + calls look). */
async function captureAndSend() {
  if (!win) return;
  try {
    const dataUrl = await captureScreen();
    if (!dataUrl) return;
    if (!win.isVisible()) win.show();
    win.webContents.send("sidecar:capture", dataUrl);
    if (Notification.isSupported() && !SMOKE) {
      new Notification({
        title: "Sidecar 旁白",
        body: "刚拍了一张屏幕，发给搭子看一眼。",
        silent: true,
      }).show();
    }
  } catch (error) {
    console.error("captureAndSend failed:", error);
  }
}

function toggleWindow() {
  if (!win) return;
  if (win.isVisible() && !win.isMinimized()) {
    win.hide();
  } else {
    win.show();
    win.focus();
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 880,
    minWidth: 900,
    minHeight: 620,
    title: "Sidecar 旁白",
    icon: ICON_PATH,
    backgroundColor: "#f5f2ec",
    autoHideMenuBar: true,
    show: !START_HIDDEN,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadURL(APP_URL);

  // Closing the window keeps the app in the tray.
  win.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });

  // Open external links in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(APP_URL) && !url.startsWith("http://127.0.0.1")) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  if (SMOKE) {
    win.webContents.once("did-finish-load", async () => {
      console.log("SIDECAR_ELECTRON_READY url=" + APP_URL);
      try {
        const dataUrl = await captureScreen();
        console.log(
          dataUrl
            ? "SIDECAR_CAPTURE_OK bytes=" + dataUrl.length
            : "SIDECAR_CAPTURE_NONE",
        );
      } catch (error) {
        console.log("SIDECAR_CAPTURE_ERR " + error.message);
      }
      setTimeout(() => {
        quitting = true;
        app.quit();
      }, 800);
    });
  }
}

function createTray() {
  const icon = nativeImage.createFromPath(ICON_PATH).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip("Sidecar 旁白 — 看得见你屏幕的语音搭子");
  const menu = Menu.buildFromTemplate([
    { label: "显示 / 隐藏窗口", click: toggleWindow },
    {
      label: `让它看一眼屏幕  (${HOTKEY_CAPTURE.replace("CommandOrControl", "Ctrl")})`,
      click: () => void captureAndSend(),
    },
    {
      label: "在浏览器中打开网页版",
      click: () => void shell.openExternal("https://outgoing-mouse-31.convex.site"),
    },
    { type: "separator" },
    {
      label: "开机自动启动（住在托盘里）",
      type: "checkbox",
      checked: Boolean(app.getLoginItemSettings().openAtLogin),
      click: (item) => {
        try {
          app.setLoginItemSettings({
            openAtLogin: item.checked,
            path: process.execPath,
            args: ["--hidden"],
          });
        } catch (error) {
          console.error("autostart toggle failed:", error);
        }
      },
    },
    {
      label: "退出 Sidecar",
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on("click", toggleWindow);
}

function allowMediaPermissions() {
  const allowed = new Set([
    "media",
    "audioCapture",
    "videoCapture",
    "clipboard-read",
    "clipboard-sanitized-write",
    "notifications",
    "fullscreen",
    "speaker-selection",
  ]);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(allowed.has(permission));
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    allowMediaPermissions();
    ipcMain.handle("sidecar:capture", async () => {
      try {
        return await captureScreen();
      } catch (error) {
        console.error("capture failed:", error);
        return null;
      }
    });
    createWindow();
    if (!SMOKE) {
      createTray();
      globalShortcut.register(HOTKEY_CAPTURE, () => void captureAndSend());
      globalShortcut.register(HOTKEY_TOGGLE, toggleWindow);
    }
  });

  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
  });
  // Stay alive in the tray when all windows are closed.
  app.on("window-all-closed", () => {});
}
