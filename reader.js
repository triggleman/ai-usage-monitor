// Reads Claude / ChatGPT usage pages for the signed-in user, two ways:
//  - "browser" (default when Chrome/Edge is installed): sign-in happens in the user's real browser,
//    on a separate profile owned by this app, so Google sign-in works. Usage is read by starting
//    that browser invisibly.
//  - "app": sign-in and reading happen in the app's own windows (Google blocks its sign-in).
// Either way only the parsed percentages and reset times leave the page; no cookies or chat text.
const { app, BrowserWindow, session } = require("electron");
const parseUsage = require("./extension/parser");
const browser = require("./browser");

const SITES = {
  claude: {
    name: "Claude",
    partition: "persist:claude",
    urls: ["https://claude.ai/settings/usage"],
    marker: /Plan usage limits/i,
    home: /^https:\/\/claude\.ai\//,
    origins: ["https://claude.ai"],
    cookieDomain: /(^|\.)claude\.ai$/,
  },
  gpt: {
    name: "ChatGPT",
    partition: "persist:chatgpt",
    urls: ["https://chatgpt.com/#settings/usage", "https://chatgpt.com/codex/settings/usage"],
    marker: /Plan limits/i,
    home: /^https:\/\/chatgpt\.com\//,
    origins: ["https://chatgpt.com", "https://auth.openai.com"],
    cookieDomain: /(^|\.)(chatgpt\.com|openai\.com)$/,
  },
};
// Developer testing only: point the reader at local mock pages (ignored in installed builds).
if (!app.isPackaged && process.env.AUM_SITES) {
  for (const [k, v] of Object.entries(JSON.parse(process.env.AUM_SITES)))
    Object.assign(SITES[k], {
      urls: v.urls,
      home: new RegExp(v.home),
      origins: v.origins || SITES[k].origins,
      cookieDomain: new RegExp(v.cookieDomain || "^127\\.0\\.0\\.1$"),
    });
}

const AUTH_PAGE =
  /\/(login|log-in|signin|sign-in|auth|oauth|authorize|magic-link|verify)\b|accounts\.google\.|appleid\.apple\.|login\.live\.|login\.microsoftonline\.|auth\.openai\.com|auth0\./i;
const CHALLENGE = /Just a moment|Verify you are human|checking your browser|cf-challenge/i;
const READ_TIMEOUT = 30000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Polls a page until it shows the usage panel, a sign-in page, a bot check, or times out.
async function waitForUsage(site, snapshot) {
  const start = Date.now();
  let challenged = false;
  while (Date.now() - start < READ_TIMEOUT) {
    const { url = "", text = "" } = (await snapshot()) || {};
    if (site.marker.test(text)) return { text };
    if (CHALLENGE.test(text.slice(0, 400))) challenged = true;
    else if (
      (AUTH_PAGE.test(url) || /\b(Log in|Sign up)\b/.test(text.slice(0, 600))) &&
      Date.now() - start > 6000
    )
      return { signedOut: true };
    await wait(1500);
  }
  return challenged ? { challenge: true } : { timeout: true };
}

function createReader(onData, getMethod) {
  const status = {};
  const set = (id, state, message = "") => (status[id] = { state, message, at: Date.now() });
  const found = browser.findBrowser();
  const method = () => (getMethod() === "app" || !found ? "app" : "browser");

  function finish(id, result) {
    const site = SITES[id];
    if (result.signedOut) return set(id, "signed-out", `Sign in to ${site.name}`);
    if (result.challenge) return set(id, "not-found", `${site.name} showed a "verify you're human" check`);
    if (!result.text) return set(id, "not-found", `${site.name} usage page didn't load`);
    const metrics = parseUsage(result.text, id);
    if (!Object.keys(metrics).length) return set(id, "not-found", `${site.name} usage not recognised`);
    onData(id, metrics);
    set(id, "ok");
  }

  // One job at a time: the browser profile can only be open in one place.
  let queue = Promise.resolve();
  const enqueue = (job) => (queue = queue.then(job, job).catch(() => {}));

  // ---------- browser method ----------
  let signInWindow = null; // the open sign-in browser process, if any
  const visibleFor = {}; // providers that needed a (hidden off-screen) normal window to pass a bot check

  async function readInBrowser(ids) {
    if (signInWindow) return;
    ids.forEach((id) => set(id, "reading", status[id]?.message));
    const run = async (list, visible) =>
      browser.withBrowser(
        found,
        async ({ page }) => {
          const out = {};
          for (const id of list) {
            const site = SITES[id];
            const p = await page(site.urls[0]);
            const snap = () =>
              p.evaluate("({url: location.href, text: document.body ? document.body.innerText : ''})");
            let result = await waitForUsage(site, snap);
            for (const url of site.urls.slice(1)) {
              if (result.text || result.signedOut) break;
              await p.navigate(url);
              result = await waitForUsage(site, snap);
            }
            out[id] = result;
          }
          return out;
        },
        { visible },
      );
    try {
      const hidden = ids.filter((id) => !visibleFor[id]),
        shown = ids.filter((id) => visibleFor[id]);
      const results = hidden.length ? await run(hidden, false) : {};
      const retry = hidden.filter((id) => results[id].challenge || results[id].timeout);
      if (retry.length || shown.length) {
        const again = await run([...retry, ...shown], true);
        for (const id of retry) if (again[id].text) visibleFor[id] = true;
        Object.assign(results, again);
      }
      for (const id of ids) finish(id, results[id]);
    } catch (e) {
      for (const id of ids) set(id, "error", `${found.name}: ${e.message}`);
    }
  }

  function signInWithBrowser(id) {
    if (signInWindow) return;
    const site = SITES[id];
    enqueue(async () => {
      const { proc, done } = browser.openForSignIn(found, site.urls[0]);
      signInWindow = proc;
      set(id, "signing-in", `Sign in to ${site.name} in ${found.name}, then close that window`);
      await done;
      signInWindow = null;
    });
    enqueue(() => readInBrowser(Object.keys(SITES)));
  }

  async function signOutOfBrowser(id) {
    const site = SITES[id];
    await enqueue(() =>
      browser.withBrowser(found, async ({ cdp, page }) => {
        const p = await page();
        const { cookies } = await cdp.send("Storage.getCookies");
        for (const c of cookies)
          if (site.cookieDomain.test(c.domain.replace(/^\./, "")))
            await cdp.send("Network.deleteCookies", { name: c.name, domain: c.domain, path: c.path }, p.sessionId);
        for (const origin of site.origins)
          await cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "all" });
      }),
    );
  }

  // ---------- app-window method ----------
  const appSignIns = {};
  const ua = app.userAgentFallback.replace(/\s(Electron|ai-usage-monitor|AI Usage Monitor)\/\S+/gi, "");
  for (const s of Object.values(SITES)) session.fromPartition(s.partition).setUserAgent(ua);
  const pageText = (wc) =>
    wc
      .executeJavaScript("({url: location.href, text: document.body ? document.body.innerText : ''})", true)
      .catch(() => ({}));

  async function readInApp(id) {
    const site = SITES[id];
    if (appSignIns[id]) return;
    set(id, "reading", status[id]?.message);
    const win = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: { partition: site.partition, sandbox: true, contextIsolation: true, backgroundThrottling: false },
    });
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    try {
      let result = { timeout: true };
      for (const url of site.urls) {
        await win.loadURL(url).catch(() => {});
        result = await waitForUsage(site, () => pageText(win.webContents));
        if (result.text || result.signedOut) break;
      }
      finish(id, result);
    } catch (e) {
      set(id, "error", String(e.message || e));
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  }

  function signInWithApp(id) {
    const site = SITES[id];
    if (appSignIns[id] && !appSignIns[id].isDestroyed()) return appSignIns[id].focus();
    const win = new BrowserWindow({
      width: 980,
      height: 780,
      title: `Sign in to ${site.name} · AI Usage Monitor`,
      autoHideMenuBar: true,
      webPreferences: { partition: site.partition, sandbox: true, contextIsolation: true },
    });
    appSignIns[id] = win;
    win.on("page-title-updated", (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(({ url }) =>
      /^https:\/\//.test(url) ? { action: "allow" } : { action: "deny" },
    );
    let sawAuth = false,
      done = false;
    const check = async () => {
      if (done || win.isDestroyed()) return;
      const { url = "", text = "" } = await pageText(win.webContents);
      if (AUTH_PAGE.test(url)) sawAuth = true;
      if (site.marker.test(text) && Object.keys(parseUsage(text, id)).length) {
        done = true;
        finish(id, { text });
        setTimeout(() => !win.isDestroyed() && win.close(), 1200);
      } else if (sawAuth && site.home.test(url) && !AUTH_PAGE.test(url)) {
        sawAuth = false;
        win.loadURL(site.urls[0]).catch(() => {});
      }
    };
    const timer = setInterval(check, 2000);
    win.webContents.on("did-navigate", check);
    win.webContents.on("did-navigate-in-page", check);
    win.on("closed", () => {
      clearInterval(timer);
      delete appSignIns[id];
      if (!done) enqueue(() => readInApp(id));
    });
    win.loadURL(site.urls[0]).catch(() => {});
    set(id, "signing-in", `Finish signing in to ${site.name}`);
  }

  return {
    status,
    browserName: found?.name || null,
    method,
    read: (id) => enqueue(() => (method() === "browser" ? readInBrowser([id]) : readInApp(id))),
    readAll: () =>
      enqueue(async () => {
        if (method() === "browser") return readInBrowser(Object.keys(SITES));
        for (const id of Object.keys(SITES)) await readInApp(id);
      }),
    signIn: (id) => (method() === "browser" ? signInWithBrowser(id) : signInWithApp(id)),
    signOut: async (id) => {
      if (method() === "browser") await signOutOfBrowser(id);
      else await session.fromPartition(SITES[id].partition).clearStorageData();
      set(id, "signed-out", `Signed out of ${SITES[id].name}`);
    },
  };
}

module.exports = { createReader, SITES };
