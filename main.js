const {
  app,
  BrowserWindow,
  ipcMain,
  Tray,
  Menu,
  nativeImage,
  shell,
  Notification,
  screen,
  nativeTheme,
} = require("electron");
const fs = require("fs"),
  path = require("path"),
  os = require("os");
const { startBridge } = require("./bridge");
const { createReader } = require("./reader");
let bridge, reader, readTimer;
const READ_EVERY = 2 * 60 * 1000;

// Start with Windows. The portable EXE runs from a temp folder, so register its real path.
function applyAutostart(on) {
  if (process.platform !== "win32" || !app.isPackaged) return;
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  app.setLoginItemSettings({ openAtLogin: !!on, path: exe, args: ["--autostart"] });
}

// Automatic updates from GitHub Releases (installed copy only; the portable EXE can't self-update).
function startUpdater() {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_FILE) return;
  try {
    const { autoUpdater } = require("electron-updater");
    const check = () => autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    check();
    setInterval(check, 6 * 60 * 60 * 1000);
  } catch (e) {
    console.error("Updater unavailable:", e);
  }
}
let win,
  tray,
  quitting = false,
  currentMode = "full",
  dockTimer;
const file = () => path.join(app.getPath("userData"), "settings.json");

// Only one copy may run: a second copy could not open the bridge port and would add a second tray icon.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => {
  if (win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(false);
    win.show();
    win.focus();
  }
});
// Windows only shows notifications for apps that declare an AppUserModelID (matches build.appId).
if (process.platform === "win32") app.setAppUserModelId("com.triggleman.aiusagemonitor");

// Windows colours the taskbar from the *system* theme (SystemUsesLightTheme), which can differ from
// the *app* theme that nativeTheme reports. Read the system value so taskbar text stays readable.
let systemDark = null;
function readSystemTheme() {
  if (process.platform !== "win32") return;
  require("child_process").execFile(
    "reg",
    ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "/v", "SystemUsesLightTheme"],
    { windowsHide: true, timeout: 3000 },
    (err, out) => {
      const m = !err && /SystemUsesLightTheme\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
      systemDark = m ? parseInt(m[1], 16) === 0 : null;
    },
  );
}
readSystemTheme();
nativeTheme.on("updated", readSystemTheme);
function load() {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    return {};
  }
}
// Totals today's Claude Code usage from local logs. Async and limited to files modified today,
// so large log folders no longer freeze the overlay.
async function scan() {
  const fsp = fs.promises;
  const root = path.join(
    process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"),
    "projects",
  );
  let files = 0,
    requests = 0,
    input = 0,
    output = 0,
    cache = 0,
    errors = 0;
  const seen = new Set(),
    today = new Date().toDateString(),
    midnight = new Date().setHours(0, 0, 0, 0);
  async function walk(dir) {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile() && p.endsWith(".jsonl")) {
        try {
          if ((await fsp.stat(p)).mtimeMs < midnight) continue;
          files++;
          for (const line of (await fsp.readFile(p, "utf8")).split("\n")) {
            if (!line.trim()) continue;
            let r;
            try {
              r = JSON.parse(line);
            } catch {
              continue;
            }
            if (
              r.type !== "assistant" ||
              new Date(r.timestamp).toDateString() !== today ||
              !r.message?.usage
            )
              continue;
            const k = r.message.id;
            if (k && seen.has(k)) continue;
            if (k) seen.add(k);
            const u = r.message.usage;
            requests++;
            input += u.input_tokens || 0;
            output += u.output_tokens || 0;
            cache += (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
          }
        } catch {
          errors++;
        }
      }
    }
  }
  try {
    await walk(root);
    return { files, requests, input, output, cache, errors };
  } catch (e) {
    return {
      error:
        e.code === "ENOENT" ? "No local Claude Code logs found." : "Could not read local logs.",
    };
  }
}
app
  .whenReady()
  .then(() => {
    const s = load();
    const keyFile = path.join(app.getPath("userData"), "pairing.key");
    let key;
    try {
      key = fs.readFileSync(keyFile, "utf8").trim();
    } catch {}
    if (!/^[a-f0-9]{48}$/.test(key || "")) {
      key = require("crypto").randomBytes(24).toString("hex");
      fs.writeFileSync(keyFile, key, { mode: 0o600 });
    }
    bridge = startBridge(17642, key);
    reader = createReader((id, metrics) => {
      const clean = {};
      for (const [k, m] of Object.entries(metrics))
        if (typeof m.percent === "number" && m.percent >= 0 && m.percent <= 100) clean[k] = m;
      bridge.data[id] = { at: Date.now(), metrics: clean, source: "app" };
    }, () => load().signInMethod);
    ipcMain.handle("sync-status", () => ({
      token: bridge.token,
      data: bridge.data,
      error: bridge.status(),
      accounts: reader.status,
    }));
    ipcMain.handle("sign-in", (_, id) => {
      if (["gpt", "claude"].includes(id)) reader.signIn(id);
    });
    ipcMain.handle("sign-out", (_, id) => ["gpt", "claude"].includes(id) && reader.signOut(id));
    ipcMain.handle("read-now", () => reader.readAll());
    ipcMain.handle("autostart", (_, on) => {
      if (typeof on === "boolean") {
        applyAutostart(on);
        fs.writeFileSync(file(), JSON.stringify({ ...load(), autostart: on }));
      }
      return load().autostart !== false;
    });
    ipcMain.handle("version", () => app.getVersion());
    ipcMain.handle("sign-in-method", (_, v) => {
      if (v === "browser" || v === "app")
        fs.writeFileSync(file(), JSON.stringify({ ...load(), signInMethod: v }));
      return { method: reader.method(), browser: reader.browserName };
    });
    applyAutostart(s.autostart !== false);
    setTimeout(() => reader.readAll(), 3000);
    readTimer = setInterval(() => reader.readAll(), READ_EVERY);
    startUpdater();
    win = new BrowserWindow({
      width: 360,
      height: 760,
      frame: false,
      alwaysOnTop: s.top !== false,
      resizable: true,
      transparent: true,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.loadFile(path.join(__dirname, "index.html"));
    win.setOpacity(s.opacity || 1);
    win.setContentProtection(false);
    win.on("close", (e) => {
      if (!quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    const icon = nativeImage.createFromDataURL(
      "data:image/png;base64," +
        require("fs").readFileSync(path.join(__dirname, "icon.png")).toString("base64"),
    );
    tray = new Tray(icon);
    tray.setToolTip("AI Usage Monitor");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: "Show overlay / restore mouse control",
          click: () => {
            win.setIgnoreMouseEvents(false);
            win.show();
          },
        },
        { label: "Refresh usage now", click: () => reader.readAll() },
        { type: "separator" },
        { label: "Sign in to Claude…", click: () => reader.signIn("claude") },
        { label: "Sign in to ChatGPT…", click: () => reader.signIn("gpt") },
        { type: "separator" },
        {
          label: "Start with Windows",
          type: "checkbox",
          checked: load().autostart !== false,
          visible: process.platform === "win32",
          click: (item) => {
            applyAutostart(item.checked);
            fs.writeFileSync(file(), JSON.stringify({ ...load(), autostart: item.checked }));
          },
        },
        { label: `Version ${app.getVersion()} · Made by ToadFx`, enabled: false },
        {
          label: "Quit",
          click: () => {
            quitting = true;
            app.quit();
          },
        },
      ]),
    );
    tray.on("click", () => {
      win.setIgnoreMouseEvents(false);
      win.show();
    });
    ipcMain.handle("load", load);
    ipcMain.handle("save", (_, s) => {
      const disk = load();
      fs.writeFileSync(
        file(),
        JSON.stringify({ ...s, autostart: disk.autostart, signInMethod: disk.signInMethod }),
      );
      win.setAlwaysOnTop(
        currentMode === "taskbar" || s.top !== false,
        currentMode === "taskbar" ? "screen-saver" : "floating",
      );
      if (currentMode === "taskbar") dock();
      win.setOpacity(Math.max(0.4, Math.min(1, Number(s.opacity) || 1)));
    });
    const sizes = { full: [360, 760], compact: [260, 190], micro: [420, 85] };
    function dock() {
      if (currentMode !== "taskbar" || !win || win.isDestroyed()) return;
      const prefs = load(),
        displays = screen.getAllDisplays(),
        d =
          displays.find((x) => String(x.id) === String(prefs.dockDisplay)) ||
          screen.getPrimaryDisplay();
      const b = d.bounds,
        a = d.workArea;
      const rect = require("./taskbar").placement(
        b,
        a,
        prefs.dockOffset,
        prefs.dockY,
        prefs.dockWidth,
      ) || {
        x: a.x + 8,
        y: a.y + a.height - 52,
        width: Math.min(Number(prefs.dockWidth) || 380, a.width - 16),
        height: 44,
      };
      const old = win.getBounds();
      if (Object.keys(rect).some((k) => rect[k] !== old[k])) win.setBounds(rect);
      if (win.isVisible() && !win.isAlwaysOnTop()) win.setAlwaysOnTop(true, "screen-saver");
    }
    function mode(v) {
      currentMode = v;
      clearInterval(dockTimer);
      win.setAlwaysOnTop(
        v === "taskbar" || load().top !== false,
        v === "taskbar" ? "screen-saver" : "floating",
      );
      win.setResizable(v !== "taskbar");
      if (v === "taskbar") {
        dock();
        dockTimer = setInterval(dock, 2000);
        return;
      }
      const size = sizes[v] || sizes.full;
      win.setSize(...size);
      const b = win.getBounds(),
        a = screen.getDisplayMatching(b).workArea;
      win.setPosition(
        Math.max(a.x, Math.min(b.x, a.x + a.width - b.width)),
        Math.max(a.y, Math.min(b.y, a.y + a.height - b.height)),
      );
    }
    win.on("focus", () => {
      if (currentMode === "taskbar") dock();
    });
    screen.on("display-metrics-changed", dock);
    ipcMain.handle("theme", () => (systemDark ?? nativeTheme.shouldUseDarkColors));
    ipcMain.handle("displays", () =>
      screen.getAllDisplays().map((d) => ({ id: String(d.id), label: d.label || String(d.id) })),
    );
    ipcMain.handle("mode", (_, v) => mode(v));
    mode(s.mode || "full");
    ipcMain.handle("notify", (_, message) => {
      if (typeof message === "string" && message.length < 200 && Notification.isSupported())
        new Notification({ title: "AI Usage Monitor", body: message }).show();
    });
    ipcMain.handle("lock", (_, v) => win.setMovable(!v));
    ipcMain.handle("through", (_, v) => win.setIgnoreMouseEvents(!!v));
    ipcMain.handle("snap", () => {
      const b = win.getBounds(),
        a = screen.getDisplayMatching(b).workArea;
      win.setPosition(a.x + a.width - b.width - 8, a.y + 8);
    });
    ipcMain.handle("hide", () => win.hide());
    ipcMain.handle("scan", scan);
    ipcMain.handle("provider", (_, id) => {
      const urls = {
        gpt: "https://chatgpt.com/#settings/usage",
        claude: "https://claude.ai/settings/usage",
      };
      if (urls[id]) return shell.openExternal(urls[id]);
    });
  })
  .catch((e) => {
    console.error("AI Usage Monitor startup failed:", e);
    app.quit();
  });
app.on("before-quit", () => {
  quitting = true;
  clearInterval(dockTimer);
  clearInterval(readTimer);
  if (bridge) bridge.server.close();
});
