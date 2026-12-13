// Built-in usage reader: the user signs in to Claude / ChatGPT once inside the app, and hidden
// windows (sharing that sign-in) open the usage pages on a timer and read the numbers with the same
// parser the browser extension uses. Sign-ins live in the app's own browser storage on this PC;
// the app never reads or sends cookies or chat text, only the parsed percentages and reset times.
const { app, BrowserWindow, session } = require("electron");
const parseUsage = require("./extension/parser");

const SITES = {
  claude: {
    name: "Claude",
    partition: "persist:claude",
    urls: ["https://claude.ai/settings/usage"],
    marker: /Plan usage limits/i,
    home: /^https:\/\/claude\.ai\//,
  },
  gpt: {
    name: "ChatGPT",
    partition: "persist:chatgpt",
    urls: ["https://chatgpt.com/#settings/usage", "https://chatgpt.com/codex/settings/usage"],
    marker: /Plan limits/i,
    home: /^https:\/\/chatgpt\.com\//,
  },
};
// Developer testing only: point the reader at local mock pages (ignored in installed builds).
if (!app.isPackaged && process.env.AUM_SITES) {
  for (const [k, v] of Object.entries(JSON.parse(process.env.AUM_SITES)))
    Object.assign(SITES[k], { urls: v.urls, home: new RegExp(v.home) });
}

const AUTH_PAGE =
  /\/(login|log-in|signin|sign-in|auth|oauth|authorize|magic-link|verify)\b|accounts\.google\.|appleid\.apple\.|login\.live\.|login\.microsoftonline\.|auth\.openai\.com|auth0\./i;
const READ_TIMEOUT = 30000;

function createReader(onData) {
  const status = {}; // provider -> { state, at, message }
  const signIns = {};
  let busy = {};

  // Present as plain Chrome so sign-in pages treat the window like a normal browser.
  const ua = app.userAgentFallback.replace(/\s(Electron|ai-usage-monitor|AI Usage Monitor)\/\S+/gi, "");
  for (const s of Object.values(SITES)) session.fromPartition(s.partition).setUserAgent(ua);

  const set = (id, state, message = "") => (status[id] = { state, message, at: Date.now() });

  const text = (wc) =>
    wc.executeJavaScript("document.body ? document.body.innerText : ''", true).catch(() => "");

  // Waits until the page shows the usage panel, a sign-in page, or time runs out.
  async function waitForUsage(win, site) {
    const until = Date.now() + READ_TIMEOUT;
    while (Date.now() < until && !win.isDestroyed()) {
      const url = win.webContents.getURL();
      const t = await text(win.webContents);
      if (site.marker.test(t)) return { text: t };
      if (AUTH_PAGE.test(url) || /\b(Log in|Sign up)\b/.test(t.slice(0, 600)))
        if (Date.now() > until - READ_TIMEOUT + 6000) return { signedOut: true };
      await new Promise((r) => setTimeout(r, 1500));
    }
    return { timeout: true };
  }

  async function read(id) {
    const site = SITES[id];
    if (busy[id] || signIns[id]) return;
    busy[id] = true;
    set(id, "reading", status[id]?.message);
    let win;
    try {
      win = new BrowserWindow({
        show: false,
        width: 1200,
        height: 900,
        webPreferences: {
          partition: site.partition,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });
      win.webContents.setAudioMuted(true);
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      let result = { timeout: true };
      for (const url of site.urls) {
        await win.loadURL(url).catch(() => {});
        result = await waitForUsage(win, site);
        if (result.text || result.signedOut) break;
      }
      if (result.signedOut) set(id, "signed-out", `Sign in to ${site.name}`);
      else if (!result.text) set(id, "not-found", `${site.name} usage page didn't load`);
      else {
        const metrics = parseUsage(result.text, id);
        if (!Object.keys(metrics).length) set(id, "not-found", `${site.name} usage not recognised`);
        else {
          onData(id, metrics);
          set(id, "ok");
        }
      }
    } catch (e) {
      set(id, "error", String(e.message || e));
    } finally {
      if (win && !win.isDestroyed()) win.destroy();
      busy[id] = false;
    }
  }

  // Visible sign-in window. Closes itself once the usage page shows the user's numbers.
  function signIn(id, parent) {
    const site = SITES[id];
    if (signIns[id] && !signIns[id].isDestroyed()) return signIns[id].focus();
    const win = new BrowserWindow({
      width: 980,
      height: 780,
      title: `Sign in to ${site.name} · AI Usage Monitor`,
      autoHideMenuBar: true,
      webPreferences: {
        partition: site.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    signIns[id] = win;
    win.on("page-title-updated", (e) => e.preventDefault());
    // Sign-in providers (Google, Apple, Microsoft) sometimes use popups; keep them in this session.
    win.webContents.setWindowOpenHandler(({ url }) =>
      /^https:\/\//.test(url)
        ? { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true } }
        : { action: "deny" },
    );
    let sawAuth = false,
      done = false;
    const check = async () => {
      if (done || win.isDestroyed()) return;
      const url = win.webContents.getURL();
      if (AUTH_PAGE.test(url)) sawAuth = true;
      const t = await text(win.webContents);
      if (site.marker.test(t)) {
        const metrics = parseUsage(t, id);
        if (Object.keys(metrics).length) {
          done = true;
          onData(id, metrics);
          set(id, "ok");
          setTimeout(() => !win.isDestroyed() && win.close(), 1200);
        }
      } else if (sawAuth && site.home.test(url) && !AUTH_PAGE.test(url)) {
        // Back on the site after signing in: go to the usage page.
        sawAuth = false;
        win.loadURL(site.urls[0]).catch(() => {});
      }
    };
    const timer = setInterval(check, 2000);
    win.webContents.on("did-navigate", check);
    win.webContents.on("did-navigate-in-page", check);
    win.on("closed", () => {
      clearInterval(timer);
      delete signIns[id];
      if (!done) setTimeout(() => read(id), 500);
    });
    win.loadURL(site.urls[0]).catch(() => {});
    set(id, "signing-in", `Finish signing in to ${site.name}`);
  }

  async function signOut(id) {
    await session.fromPartition(SITES[id].partition).clearStorageData();
    set(id, "signed-out", `Signed out of ${SITES[id].name}`);
  }

  const readAll = () => Promise.allSettled(Object.keys(SITES).map(read));
  return { read, readAll, signIn, signOut, status };
}

module.exports = { createReader, SITES };
