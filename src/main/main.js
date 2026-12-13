// Headroom: Claude and ChatGPT plan limits, Claude Code tokens and API spend in a small widget
// that sits in a screen corner or in the empty space on the Windows taskbar. Made by ToadFx.
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, nativeTheme, Notification, screen, shell, clipboard, dialog } =
  require("electron");
const fs = require("fs"),
  path = require("path");

if (!app.requestSingleInstanceLock()) app.exit(0);
if (process.platform === "win32") app.setAppUserModelId("com.toadfx.headroom");

const store = require("./store");
const { createWeb } = require("./sources/web");
const { createEngine } = require("./engine");
const place = require("./placement");

const UI = path.join(__dirname, "..", "ui");
const ICON = path.join(__dirname, "..", "..", "assets", "icon.png");
const PANEL_WIDTH = 320;

// ---------- log (kept small; shown by "Copy diagnostics") ----------
function log(msg) {
  try {
    const f = store.file("headroom.log");
    if (fs.existsSync(f) && fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + ".old");
    fs.appendFileSync(f, `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}
process.on("uncaughtException", (e) => log(`uncaught: ${e.stack || e}`));

// ---------- Windows taskbar theme (system theme can differ from the app theme) ----------
let taskbarDark = null;
function readTaskbarTheme() {
  if (process.platform !== "win32") return;
  require("child_process").execFile(
    "reg",
    ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "/v", "SystemUsesLightTheme"],
    { windowsHide: true, timeout: 3000 },
    (err, out) => {
      const m = !err && /SystemUsesLightTheme\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
      taskbarDark = m ? parseInt(m[1], 16) === 0 : null;
      pushState();
    },
  );
}
const theme = () => ({
  app: nativeTheme.shouldUseDarkColors ? "dark" : "light",
  taskbar: (taskbarDark ?? nativeTheme.shouldUseDarkColors) ? "dark" : "light",
});

// ---------- start with Windows ----------
function applyAutostart() {
  if (process.platform !== "win32" || !app.isPackaged) return;
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  app.setLoginItemSettings({ openAtLogin: !!store.get().autostart, path: exe, args: ["--autostart"] });
}

let panel, strip, settingsWin, tray, engine, web;
let lastPlaced = null;
const zoom = () => store.get().cardScale || 1;
let quitting = false,
  panelSize = { width: PANEL_WIDTH, height: 360 },
  stripWidth = 260;

const winPrefs = {
  preload: path.join(__dirname, "..", "preload.js"),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
};

function payload() {
  const s = store.get();
  return {
    ...engine.state,
    theme: theme(),
    settings: s,
    keys: { anthropic: store.hasSecret("anthropicAdmin"), openai: store.hasSecret("openaiAdmin") },
    icons: iconUrls(),
    iconDark: store.get().iconDark || {},
    displays: displayList(),
    version: app.getVersion(),
  };
}
// Makes any picked image work as a small icon: white becomes transparent, and we note whether
// the artwork is dark so it can be shown light on a dark taskbar.
function prepareIcon(img) {
  const size = 64;
  const scaled = img.resize({ width: size, height: size, quality: "best" });
  const px = Buffer.from(scaled.toBitmap()); // BGRA
  // Treat near-white as background (logos usually come on white): clear it, soften the edges.
  for (let i = 0; i < px.length; i += 4) {
    const min = Math.min(px[i], px[i + 1], px[i + 2]);
    if (min >= 235) px[i + 3] = 0;
    else if (min > 190) px[i + 3] = Math.min(px[i + 3], Math.round(((235 - min) / 45) * 255));
  }
  let lum = 0,
    n = 0;
  for (let i = 0; i < px.length; i += 4)
    if (px[i + 3] > 128) {
      lum += 0.0722 * px[i] + 0.7152 * px[i + 1] + 0.2126 * px[i + 2];
      n++;
    }
  const out = nativeImage.createFromBitmap(px, { width: size, height: size });
  return { png: out.toPNG(), dark: n > 0 && lum / n < 60 };
}

// Custom taskbar icons: the user picks an image, we keep a 64px PNG copy in the app's folder.
const iconFile = (id) => store.file(`icon-${id}.png`);
function iconUrls() {
  const out = {};
  for (const id of ["claude", "gpt"])
    try {
      out[id] = store.get().icons?.[id] ? `data:image/png;base64,${fs.readFileSync(iconFile(id)).toString("base64")}` : null;
    } catch {
      out[id] = null;
    }
  return out;
}

function displayList() {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: String(d.id),
    label: `${d.label || `Screen ${i + 1}`} · ${d.size.width}×${d.size.height}${d.id === primary ? " (main)" : ""}`,
  }));
}

function pushState() {
  if (!engine) return;
  const p = payload();
  for (const w of [panel, strip, settingsWin]) if (w && !w.isDestroyed()) w.webContents.send("state", p);
  updateTray(p);
}

// ---------- the card ----------
function createPanel() {
  panel = new BrowserWindow({
    width: PANEL_WIDTH,
    height: panelSize.height,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: winPrefs,
  });
  panel.loadFile(path.join(UI, "index.html"), { query: { view: "panel" } });
  panel.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      panel.hide();
    }
  });
  panel.on("blur", () => {
    if (store.get().mode === "taskbar" && !panel.webContents.isDevToolsOpened()) {
      hiddenByBlurAt = Date.now();
      panel.hide();
    }
  });
  panel.on("moved", () => {
    if (store.get().mode !== "corner") return;
    const b = panel.getBounds();
    // Ignore moves we made ourselves; only remember where the user dragged it.
    if (lastPlaced && b.x === lastPlaced.x && b.y === lastPlaced.y) return;
    store.set({ panelPos: { x: b.x, y: b.y } });
  });
  panel.once("ready-to-show", layout);
  panel.webContents.on("did-finish-load", () => panel.webContents.setZoomFactor(zoom()));
}

function displayFor(id) {
  return screen.getAllDisplays().find((d) => String(d.id) === String(id)) || screen.getPrimaryDisplay();
}

function placePanel() {
  const s = store.get();
  if (s.mode === "corner") {
    const wa = s.panelPos ? screen.getDisplayNearestPoint(s.panelPos).workArea : displayFor(s.screen).workArea;
    const r = s.panelPos
      ? place.clampInto({ ...s.panelPos, ...panelSize }, wa)
      : place.cornerBounds(wa, s.corner, panelSize);
    lastPlaced = r;
    panel.setBounds(r);
  } else if (strip) {
    const d = displayFor(s.screen);
    const bar = place.taskbarRect(d.bounds, d.workArea);
    panel.setBounds(place.popupBounds(strip.getBounds(), d.workArea, panelSize, bar?.edge));
  }
}

// ---------- the taskbar strip ----------
function createStrip() {
  strip = new BrowserWindow({
    width: stripWidth,
    height: 40,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: winPrefs,
  });
  strip.setAlwaysOnTop(true, "screen-saver");
  strip.loadFile(path.join(UI, "index.html"), { query: { view: "strip" } });
  strip.once("ready-to-show", layout);
}

let stripDragging = false;
function placeStrip() {
  if (stripDragging) return;
  const s = store.get();
  const d = displayFor(s.screen);
  const r = place.stripBounds(d.bounds, d.workArea, s.taskbarOffset, stripWidth);
  const old = strip.getBounds();
  if (old.x !== r.x || old.y !== r.y || old.width !== r.width || old.height !== r.height)
    strip.setBounds({ x: r.x, y: r.y, width: r.width, height: r.height });
}

let keepOnTop;
function layout() {
  const s = store.get();
  clearInterval(keepOnTop);
  if (s.mode === "taskbar") {
    if (!strip) createStrip();
    placeStrip();
    strip.showInactive();
    panel.setAlwaysOnTop(true, "screen-saver");
    panel.hide();
    // Clicking the taskbar raises it over everything; put the strip back on top.
    keepOnTop = setInterval(() => {
      if (strip && !strip.isDestroyed()) {
        strip.setAlwaysOnTop(true, "screen-saver");
        strip.moveTop();
        placeStrip();
      }
    }, 1500);
  } else {
    if (strip) strip.hide();
    panel.setAlwaysOnTop(true, "floating");
    placePanel();
    panel.showInactive();
  }
}

let hiddenByBlurAt = 0;
function togglePanel() {
  if (store.get().mode !== "taskbar") return panel.show();
  if (panel.isVisible()) return panel.hide();
  // Clicking the strip while the card is open blurs the card first; don't reopen it.
  if (Date.now() - hiddenByBlurAt < 400) return;
  placePanel();
  panel.show();
  panel.focus();
}

// ---------- settings ----------
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 560,
    height: 720,
    minWidth: 480,
    title: "Headroom settings",
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1c1d21" : "#f6f6f8",
    icon: ICON,
    webPreferences: winPrefs,
  });
  settingsWin.loadFile(path.join(UI, "settings.html"));
  settingsWin.on("closed", () => (settingsWin = null));
}

// ---------- tray ----------
const pctText = (r) =>
  r?.state === "ok" ? r.windows.map((w) => `${w.label} ${Math.round(w.used)}%`).join(", ") : "not connected";
function updateTray(p) {
  if (!tray) return;
  tray.setToolTip(`Headroom\nClaude: ${pctText(p.claude)}\nChatGPT: ${pctText(p.gpt)}`.slice(0, 127));
}
function buildTrayMenu() {
  const s = store.get();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show Headroom", click: () => (store.get().mode === "taskbar" ? togglePanel() : panel.show()) },
      { label: "Refresh now", click: () => engine.refreshAll() },
      { type: "separator" },
      {
        label: "Sit in a screen corner",
        type: "radio",
        checked: s.mode === "corner",
        click: () => store.set({ mode: "corner" }),
      },
      {
        label: "Sit on the taskbar",
        type: "radio",
        checked: s.mode === "taskbar",
        click: () => store.set({ mode: "taskbar" }),
      },
      { type: "separator" },
      { label: "Settings…", click: openSettings },
      {
        label: "Start with Windows",
        type: "checkbox",
        checked: s.autostart,
        visible: process.platform === "win32",
        click: (i) => store.set({ autostart: i.checked }),
      },
      { label: `Headroom ${app.getVersion()} · Made by ToadFx`, enabled: false },
      {
        label: "Quit",
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

// ---------- IPC ----------
const URLS = {
  claudeUsage: "https://claude.ai/settings/usage",
  gptUsage: "https://chatgpt.com/codex/settings/usage",
  anthropicKeys: "https://console.anthropic.com/settings/admin-keys",
  openaiKeys: "https://platform.openai.com/settings/organization/admin-keys",
  claudeCode: "https://claude.com/claude-code",
  codex: "https://developers.openai.com/codex/cli",
  repo: "https://github.com/triggleman/ai-usage-monitor",
};
const ALLOWED_SETTINGS = new Set([
  "mode",
  "corner",
  "taskbarOffset",
  "screen",
  "autostart",
  "notify",
  "claudeSource",
  "gptSource",
  "showCode",
  "showSpend",
  "opacity",
  "stripScale",
  "cardScale",
  "iconStyle",
]);
const clampScale = (v, lo, hi) => Math.round(Math.max(lo, Math.min(hi, Number(v) || 1)) * 100) / 100;

function registerIpc() {
  ipcMain.handle("state", () => payload());
  ipcMain.handle("refresh", () => engine.refreshAll());
  ipcMain.handle("settings:set", (_, patch) => {
    const clean = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => ALLOWED_SETTINGS.has(k)));
    if ("corner" in clean || "screen" in clean) clean.panelPos = null;
    if ("stripScale" in clean) clean.stripScale = clampScale(clean.stripScale, 0.6, 1.6);
    if ("cardScale" in clean) clean.cardScale = clampScale(clean.cardScale, 0.8, 1.4);
    store.set(clean);
  });
  ipcMain.handle("key:set", async (_, name, value) => {
    if (!["anthropicAdmin", "openaiAdmin"].includes(name)) return;
    store.setSecret(name, typeof value === "string" ? value.trim() : "");
    await engine.refreshSpend();
    return payload().spend;
  });
  ipcMain.handle("web:connect", (_, id) => ["claude", "gpt"].includes(id) && engine.connect(id));
  ipcMain.handle("web:disconnect", (_, id) => ["claude", "gpt"].includes(id) && engine.disconnect(id));
  ipcMain.handle("open", (_, what) => URLS[what] && shell.openExternal(URLS[what]));
  ipcMain.handle("open:settings", openSettings);
  ipcMain.handle("panel:toggle", togglePanel);
  ipcMain.handle("panel:hide", () => panel.hide());
  ipcMain.handle("panel:size", (_, h) => {
    const height = Math.max(120, Math.min(1200, Math.ceil((Number(h) || 0) * zoom())));
    if (height === panelSize.height && panelSize.width === Math.round(PANEL_WIDTH * zoom())) return;
    panelSize = { width: Math.round(PANEL_WIDTH * zoom()), height };
    placePanel();
  });
  ipcMain.handle("strip:size", (_, w) => {
    const width = Math.max(120, Math.min(600, Math.ceil(Number(w) || 0)));
    if (width === stripWidth || !strip) return;
    stripWidth = width;
    placeStrip();
  });
  // The strip is dragged sideways along the taskbar (vertical position stays locked).
  ipcMain.handle("strip:drag", (_, dx, done) => {
    if (!strip) return;
    const s = store.get();
    const d = displayFor(s.screen);
    const offset = Math.max(0, Math.min(d.bounds.width - stripWidth, s.taskbarOffset + Math.round(dx)));
    stripDragging = !done;
    if (done) store.set({ taskbarOffset: offset });
    else {
      const r = place.stripBounds(d.bounds, d.workArea, offset, stripWidth);
      strip.setBounds(r);
    }
  });
  ipcMain.handle("icon:pick", async (_, id) => {
    if (!["claude", "gpt"].includes(id)) return;
    const r = await dialog.showOpenDialog(settingsWin || panel, {
      title: `Choose an icon for ${id === "claude" ? "Claude" : "ChatGPT"}`,
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "ico"] }],
      properties: ["openFile"],
    });
    if (r.canceled || !r.filePaths[0]) return;
    const img = nativeImage.createFromPath(r.filePaths[0]);
    if (img.isEmpty()) throw new Error("That file isn't an image Headroom can read (use PNG, JPG or ICO)");
    const { png, dark } = prepareIcon(img);
    fs.writeFileSync(iconFile(id), png);
    store.set({ icons: { ...store.get().icons, [id]: true }, iconDark: { ...store.get().iconDark, [id]: dark } });
  });
  ipcMain.handle("icon:clear", (_, id) => {
    if (!["claude", "gpt"].includes(id)) return;
    try {
      fs.rmSync(iconFile(id), { force: true });
    } catch {}
    store.set({ icons: { ...store.get().icons, [id]: false } });
  });
  // Right-click menu on the strip.
  ipcMain.handle("strip:menu", () => {
    const s = store.get();
    Menu.buildFromTemplate([
      { label: "Bigger", click: () => store.set({ stripScale: clampScale(s.stripScale + 0.1, 0.6, 1.6) }) },
      { label: "Smaller", click: () => store.set({ stripScale: clampScale(s.stripScale - 0.1, 0.6, 1.6) }) },
      { label: "Default size", click: () => store.set({ stripScale: 1 }) },
      { type: "separator" },
      { label: "Change icons…", click: openSettings },
      { label: "Move to a screen corner", click: () => store.set({ mode: "corner" }) },
      { label: "Settings…", click: openSettings },
    ]).popup({ window: strip });
  });
  ipcMain.handle("diagnostics", () => {
    let logText = "";
    try {
      logText = fs.readFileSync(store.file("headroom.log"), "utf8").split("\n").slice(-60).join("\n");
    } catch {}
    const p = payload();
    const brief = (r) => (r ? { state: r.state, via: r.via, message: r.message, windows: r.windows?.length } : null);
    const text = [
      `Headroom ${app.getVersion()} on ${process.platform} ${require("os").release()}`,
      `browser: ${p.web.browser || "none"}`,
      `claude: ${JSON.stringify(brief(p.claude))}`,
      `chatgpt: ${JSON.stringify(brief(p.gpt))}`,
      `code: ${p.code?.state} ${p.code?.message || ""}`,
      `settings: ${JSON.stringify({ ...p.settings, panelPos: undefined })}`,
      "--- log ---",
      logText,
    ].join("\n");
    clipboard.writeText(text);
    return text;
  });
}

// ---------- updates (installed copy only) ----------
function startUpdater() {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_FILE) return;
  try {
    const { autoUpdater } = require("electron-updater");
    const check = () => autoUpdater.checkForUpdatesAndNotify().catch((e) => log(`update check: ${e.message}`));
    setTimeout(check, 10000);
    setInterval(check, 6 * 3600000);
  } catch (e) {
    log(`updater unavailable: ${e.message}`);
  }
}

app.on("second-instance", () => {
  if (!panel) return;
  if (store.get().mode === "taskbar") togglePanel();
  else panel.show();
});

app.whenReady().then(() => {
  log(`start ${app.getVersion()}`);
  web = createWeb(path.join(app.getPath("userData"), "browser-profile"), log);
  engine = createEngine({
    store,
    web,
    log,
    notify: (body) => {
      if (Notification.isSupported()) new Notification({ title: "Headroom", body, icon: ICON }).show();
    },
  });
  registerIpc();
  createPanel();
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.on("click", () => (store.get().mode === "taskbar" ? togglePanel() : panel.show()));
  buildTrayMenu();
  readTaskbarTheme();
  nativeTheme.on("updated", () => {
    readTaskbarTheme();
    pushState();
  });
  const LAYOUT_KEYS = ["mode", "corner", "taskbarOffset", "screen"];
  store.onChange((_, patch) => {
    if ("autostart" in patch) applyAutostart();
    if ("mode" in patch || "autostart" in patch) buildTrayMenu();
    if ("cardScale" in patch && panel) panel.webContents.setZoomFactor(zoom());
    if (LAYOUT_KEYS.some((k) => k in patch) && !("panelPos" in patch && Object.keys(patch).length === 1)) layout();
    pushState();
  });
  screen.on("display-metrics-changed", () => {
    layout();
    pushState();
  });
  screen.on("display-added", () => {
    layout();
    pushState();
  });
  screen.on("display-removed", () => {
    layout();
    pushState();
  });
  engine.subscribe(pushState);
  engine.start();
  applyAutostart();
  startUpdater();
});

app.on("window-all-closed", (e) => e.preventDefault());
app.on("before-quit", () => {
  quitting = true;
  engine?.stop();
});
