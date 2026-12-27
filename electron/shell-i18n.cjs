// Shell strings (tray, notifications, window title, tray menu) in 中文 and
// English. The renderer tells the main process which interface language is
// on (`window.sidecarDesktop.setLang(lang)`), so the tray, tooltips and
// notifications match the app language. Plain CommonJS, no Electron imports,
// so it can be required from main.cjs and tested on its own.

const SHELL_STRINGS = {
  zh: {
    appName: "Close friend",
    windowTitle: "Close friend",
    tagline: "Close friend — 看得见你屏幕的语音搭子",
    unread: "Close friend — {0} 条未读",
    notifyTitle: "Close friend",
    notifyBody: "刚拍了一张屏幕，发给搭子看一眼。",
    trayShowHide: "显示 / 隐藏窗口",
    trayCapture: "让它看一眼屏幕  ({0})",
    trayOpenWeb: "在浏览器中打开网页版",
    trayAutostart: "开机自动启动（住在托盘里）",
    trayQuit: "退出 Close friend",
    pointText: "看这里",
  },
  en: {
    appName: "Close friend",
    windowTitle: "Close friend",
    tagline: "Close friend — a voice companion that sees your screen",
    unread: "Close friend — {0} unread",
    notifyTitle: "Close friend",
    notifyBody: "Just snapped the screen and sent it to your buddy.",
    trayShowHide: "Show / hide window",
    trayCapture: "Take a look at my screen  ({0})",
    trayOpenWeb: "Open the web version in your browser",
    trayAutostart: "Start at login (stay in the tray)",
    trayQuit: "Quit Close friend",
    pointText: "Look here",
  },
};

/** The string table for a language code ("en" → English, anything else → 中文). */
function shellStrings(lang) {
  return SHELL_STRINGS[lang === "en" ? "en" : "zh"];
}

/** Fill {0}, {1}… placeholders. */
function format(template, ...args) {
  return String(template).replace(/\{(\d+)\}/g, (match, index) => {
    const value = args[Number(index)];
    return value === undefined ? match : String(value);
  });
}

module.exports = { SHELL_STRINGS, shellStrings, format };
