// Close friend — Electron tray shell.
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
const { format: fillShell, shellStrings } = require("./shell-i18n.cjs");
const { availableDisplays, displayInfo, focusPixels } = require("./displays.cjs");
const { preferredSystemLanguages } = require("./locale.cjs");

const DEV = process.argv.includes("--dev");
const SMOKE = process.argv.includes("--smoke");
// Smoke test for the pointer overlay: show a ring, count its pixels, exit.
const SMOKE_POINT = process.argv.includes("--smoke-point");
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
let pointerWin = null;
let pointerTimer = null;
let selectedDisplayId = null;

/** The capture source explicitly selected by the renderer (not guessed by UI). */
function chosenDisplay(id) {
  return availableDisplays(screen.getAllDisplays(), id ?? screen.getPrimaryDisplay().id, screen.getPrimaryDisplay().id);
}

function displayBounds(id) {
  const display = chosenDisplay(id ?? selectedDisplayId);
  return display ? display.bounds : screen.getPrimaryDisplay().bounds;
}

function displayChoices() {
  const primary = screen.getPrimaryDisplay();
  return screen.getAllDisplays().map((display) => displayInfo(display, primary.id));
}

let unreadCount = 0;
let quitting = false;
// Interface language of the renderer, reported over IPC (sidecar:lang):
// tray menu, tooltips, notifications and the window title all follow it.
let shellLang = "zh";

/** Look up a shell string in the current interface language. */
function S(key, ...args) {
  return fillShell(shellStrings(shellLang)[key] ?? key, ...args);
}

/** Capture the selected display as a JPEG data URL (no browser picker). */
async function captureScreen(displayId) {
  const display = chosenDisplay(displayId ?? selectedDisplayId);
  if (!display) return null;
  selectedDisplayId = display.id;
  const { width, height } = display.size;
  const maxEdge = 1280;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.max(64, Math.round(width * scale)),
      height: Math.max(64, Math.round(height * scale)),
    },
  });
  const capture = sources.find((source) => String(source.display_id) === String(display.id));
  // Never silently substitute a different screen if this pick is unavailable.
  if (!capture) {
    console.error("Screen capture source unavailable for selected display", display.id);
    return null;
  }
  const jpeg = capture.thumbnail.toJPEG(78);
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
        title: S("notifyTitle"),
        body: S("notifyBody"),
        silent: true,
      }).show();
    }
  } catch (error) {
    console.error("captureAndSend failed:", error);
  }
}

/** Hide the pointer overlay (if any) right away. */
function hidePointer() {
  if (pointerTimer) {
    clearTimeout(pointerTimer);
    pointerTimer = null;
  }
  if (pointerWin && !pointerWin.isDestroyed()) pointerWin.hide();
}

/** Lazily create the click-through transparent window that draws the ring. */
function ensurePointerWindow(displayId) {
  const bounds = displayBounds(displayId);
  if (pointerWin && !pointerWin.isDestroyed()) {
    // A later frame can belong to a different monitor from the previous frame.
    pointerWin.setBounds(bounds);
    return pointerWin;
  }

  pointerWin = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "overlay-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  pointerWin.setIgnoreMouseEvents(true);
  pointerWin.setAlwaysOnTop(true, "screen-saver");
  try {
    pointerWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // not supported on every platform
  }
  pointerWin.loadFile(path.join(__dirname, "overlay.html"));
  return pointerWin;
}

/**
 * Draw a ring on the primary screen around a normalized box ({x,y,w,h} of
 * the screenshot the agent just looked at) and fade it out after a few seconds.
 */
function showPoint(payload) {
  if (!payload || typeof payload !== "object") return;
  const focus = payload.focus;
  if (!focus || typeof focus !== "object") return;
  const nums = [focus.x, focus.y, focus.w, focus.h];
  if (nums.some((value) => typeof value !== "number" || !Number.isFinite(value))) {
    return;
  }
  try {
    const overlay = ensurePointerWindow(payload.displayId);
    const rect = focusPixels(focus, displayBounds(payload.displayId));
    const text =
      typeof payload.text === "string" ? payload.text.trim().slice(0, 80) : "";
    // Optional ring colour (#rrggbb) so the ring can match the persona.
    const color =
      typeof payload.color === "string" && /^#[0-9a-fA-F]{6}$/.test(payload.color)
        ? payload.color
        : undefined;
    const send = () => {
      if (overlay.isDestroyed()) return;
      overlay.webContents.send("pointer:show", { rect, text, color });
      overlay.showInactive();
      if (pointerTimer) clearTimeout(pointerTimer);
      pointerTimer = setTimeout(() => {
        if (pointerWin && !pointerWin.isDestroyed()) pointerWin.hide();
      }, 3800);
    };
    if (overlay.webContents.isLoading()) {
      overlay.webContents.once("did-finish-load", send);
    } else {
      send();
    }
  } catch (error) {
    console.error("showPoint failed:", error);
  }
}

/** Tray tooltip shows the unread count (the window's title bar is hidden). */
function setTrayUnread(count) {
  unreadCount = Math.max(0, Math.floor(Number(count) || 0));
  if (!tray) return;
  tray.setToolTip(
    unreadCount > 0 ? S("unread", unreadCount) : S("tagline"),
  );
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
    title: S("windowTitle"),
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

  if (SMOKE_POINT) {
    win.webContents.once("did-finish-load", () => {
      showPoint({ focus: { x: 0.5, y: 0.4, w: 0.2, h: 0.12 }, text: S("pointText") });
      setTimeout(async () => {
        try {
          if (!pointerWin || pointerWin.isDestroyed()) {
            console.log("SIDECAR_POINT_NONE");
          } else {
            const image = await pointerWin.webContents.capturePage();
            const bitmap = image.toBitmap();
            let lit = 0;
            for (let i = 3; i < bitmap.length; i += 4) {
              if (bitmap[i] > 8) lit++;
            }
            const size = image.getSize();
            console.log(
              "SIDECAR_POINT_PIXELS " + lit + " size=" + size.width + "x" + size.height,
            );
          }
        } catch (error) {
          console.log("SIDECAR_POINT_ERR " + error.message);
        }
        quitting = true;
        app.quit();
      }, 1600);
    });
  }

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

/** Build the tray menu in the current interface language. */
function trayTemplate() {
  return [
    { label: S("trayShowHide"), click: toggleWindow },
    {
      label: S("trayCapture", HOTKEY_CAPTURE.replace("CommandOrControl", "Ctrl")),
      click: () => void captureAndSend(),
    },
    {
      label: S("trayOpenWeb"),
      click: () => void shell.openExternal("https://outgoing-mouse-31.convex.site"),
    },
    { type: "separator" },
    {
      label: S("trayAutostart"),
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
      label: S("trayQuit"),
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ];
}

function applyTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate(trayTemplate()));
  tray.setToolTip(unreadCount > 0 ? S("unread", unreadCount) : S("tagline"));
}

/** The renderer reports its interface language; tray + notifications follow. */
function setShellLang(lang) {
  const next = lang === "en" ? "en" : "zh";
  if (next === shellLang) return;
  shellLang = next;
  applyTrayMenu();
  if (win && !win.isDestroyed()) win.setTitle(S("windowTitle"));
}

function createTray() {
  const icon = nativeImage.createFromPath(ICON_PATH).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  applyTrayMenu();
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
    ipcMain.handle("sidecar:displays", () => displayChoices());
    ipcMain.handle("sidecar:display", (_event, displayId) => {
      selectedDisplayId = displayId;
      return chosenDisplay(selectedDisplayId)?.id ? String(chosenDisplay(selectedDisplayId).id) : null;
    });
    ipcMain.handle("sidecar:capture", async (_event, displayId) => {
      try {
        return await captureScreen(displayId);
      } catch (error) {
        console.error("capture failed:", error);
        return null;
      }
    });
    ipcMain.on("sidecar:point", (_event, payload) => showPoint(payload));
    ipcMain.on("sidecar:unread", (_event, count) => setTrayUnread(count));
    ipcMain.on("sidecar:lang", (_event, lang) => setShellLang(lang));
    // Read-only preference for first-run localization; no other OS settings are exposed.
    ipcMain.on("sidecar:system-languages", (event) => {
      event.returnValue = preferredSystemLanguages(app);
    });
    createWindow();
    if (!SMOKE && !SMOKE_POINT) {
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
