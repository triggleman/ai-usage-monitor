// Settings (plain JSON) and secrets (API keys, encrypted with the OS keychain via safeStorage).
const { app, safeStorage } = require("electron");
const fs = require("fs"),
  path = require("path");

const DEFAULTS = {
  mode: "corner", // "corner" | "taskbar"
  corner: "bottom-right",
  panelPos: null, // {x, y} once the user drags the card
  taskbarOffset: 220,
  screen: null, // display id the widget lives on (null = main screen)
  icons: { claude: false, gpt: false }, // custom taskbar icons the user picked
  iconDark: { claude: false, gpt: false }, // picked icon is dark artwork (shown light on dark themes)
  autostart: true,
  notify: true,
  claudeSource: "auto", // "auto" | "code" | "browser" | "off"
  gptSource: "auto",
  webConnected: { claude: false, gpt: false },
  showCode: true,
  showSpend: true,
  opacity: 1,
  iconStyle: "name", // strip marks: "name" (Claude / GPT) or "letter" (C / G)
  stripScale: 1, // taskbar strip size (0.6 to 1.6)
  cardScale: 1, // card size (0.8 to 1.4)
};

const file = (n) => path.join(app.getPath("userData"), n);

function readJson(n) {
  try {
    return JSON.parse(fs.readFileSync(file(n), "utf8"));
  } catch {
    return {};
  }
}
function writeJson(n, v) {
  const tmp = file(n) + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2));
  fs.renameSync(tmp, file(n));
}

// Linux machines without a keyring (developer testing) fall back to Chromium's basic obfuscation.
// Windows always has DPAPI, so installed copies always encrypt for real.
if (process.platform === "linux" && !app.isPackaged) {
  try {
    safeStorage.setUsePlainTextEncryption(true);
  } catch {}
}

let settings = { ...DEFAULTS, ...readJson("settings.json") };
settings.webConnected = { ...DEFAULTS.webConnected, ...settings.webConnected };

const listeners = new Set();
const store = {
  get: () => settings,
  set(patch) {
    settings = { ...settings, ...patch };
    writeJson("settings.json", settings);
    listeners.forEach((f) => f(settings, patch));
    return settings;
  },
  onChange: (f) => listeners.add(f),

  // Secrets never go to the renderer; it only learns whether one is saved.
  getSecret(name) {
    const v = readJson("secrets.json")[name];
    if (!v) return null;
    try {
      return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(v, "base64")) : null;
    } catch {
      return null;
    }
  },
  setSecret(name, value) {
    const all = readJson("secrets.json");
    if (!value) delete all[name];
    else {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure storage isn't available on this PC");
      all[name] = safeStorage.encryptString(value).toString("base64");
    }
    writeJson("secrets.json", all);
  },
  hasSecret: (name) => !!readJson("secrets.json")[name],
  file,
};

module.exports = store;
