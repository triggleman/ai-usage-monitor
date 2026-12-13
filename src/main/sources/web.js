// Fallback for people without Claude Code / Codex: connect through their own Chrome or Edge.
// - Connect: opens a normal browser window (no automation attached, so Google sign-in works) on a
//   separate profile that belongs to Headroom. The user signs in and closes the window.
// - Read: starts that browser invisibly on the same profile and reads the sites' own usage JSON
//   (claude.ai organisations + usage, chatgpt.com session + wham/usage), then closes it.
// Connecting always cancels a read in progress, so the button never waits behind one.
const fs = require("fs"),
  path = require("path"),
  { spawn } = require("child_process");
const { normalizeClaudeUsage } = require("./claude");
const { normalizeCodexUsage } = require("./codex");

const SITES = {
  claude: {
    name: "Claude",
    signIn: process.env.HEADROOM_WEB_CLAUDE_SIGNIN || "https://claude.ai/login",
    base: process.env.HEADROOM_WEB_CLAUDE || "https://claude.ai",
    cookieDomain: /(^|\.)claude\.ai$/,
  },
  gpt: {
    name: "ChatGPT",
    signIn: process.env.HEADROOM_WEB_GPT_SIGNIN || "https://chatgpt.com/auth/login",
    base: process.env.HEADROOM_WEB_GPT || "https://chatgpt.com",
    cookieDomain: /(^|\.)(chatgpt\.com|openai\.com)$/,
  },
};
if (process.env.HEADROOM_WEB_COOKIE_DOMAIN_CLAUDE)
  SITES.claude.cookieDomain = new RegExp(process.env.HEADROOM_WEB_COOKIE_DOMAIN_CLAUDE);
if (process.env.HEADROOM_WEB_COOKIE_DOMAIN_GPT)
  SITES.gpt.cookieDomain = new RegExp(process.env.HEADROOM_WEB_COOKIE_DOMAIN_GPT);

function findBrowser() {
  const env = process.env,
    list = [];
  if (process.platform === "win32") {
    const bases = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean);
    for (const b of bases) list.push(["Chrome", path.join(b, "Google", "Chrome", "Application", "chrome.exe")]);
    for (const b of bases) list.push(["Edge", path.join(b, "Microsoft", "Edge", "Application", "msedge.exe")]);
    for (const b of bases)
      list.push(["Brave", path.join(b, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")]);
  } else if (process.platform === "darwin") {
    list.push(["Chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]);
    list.push(["Edge", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]);
  } else {
    for (const n of ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"]) list.push(["Chrome", `/usr/bin/${n}`]);
  }
  const hit = list.find(([, p]) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
  return hit ? { name: hit[0], path: hit[1] } : null;
}

function createWeb(profileDir, log = () => {}) {
  const browser = findBrowser();
  let running = null; // { proc, kind: 'read' | 'signin' }

  function launch(extra, kind) {
    fs.mkdirSync(profileDir, { recursive: true });
    const args = [
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-features=Translate",
      ...extra,
    ];
    if (process.getuid?.() === 0) args.push("--no-sandbox"); // Linux root, developer testing only
    const proc = spawn(browser.path, args, { stdio: "ignore" });
    proc.on("error", (e) => log(`browser launch failed: ${e.message}`));
    running = { proc, kind };
    proc.once("exit", () => {
      if (running?.proc === proc) running = null;
    });
    return proc;
  }

  const exited = (proc) => new Promise((r) => (proc.exitCode !== null || proc.signalCode ? r() : proc.once("exit", r)));

  async function stopRunning() {
    if (!running) return;
    const { proc } = running;
    try {
      proc.kill();
    } catch {}
    await Promise.race([exited(proc), new Promise((r) => setTimeout(r, 4000))]);
  }

  async function devtools(proc) {
    const file = path.join(profileDir, "DevToolsActivePort");
    for (let i = 0; i < 120; i++) {
      if (proc.exitCode !== null) throw new Error("Browser closed");
      let lines = null;
      try {
        lines = fs.readFileSync(file, "utf8").trim().split("\n");
      } catch {}
      if (lines?.[0] && lines[1]) {
        const ws = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
        await new Promise((ok, fail) => {
          ws.onopen = ok;
          ws.onerror = () => fail(new Error("Couldn't connect to the browser"));
        });
        let id = 0;
        const pending = new Map();
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data);
          const p = pending.get(m.id);
          if (!p) return;
          pending.delete(m.id);
          m.error ? p.fail(new Error(m.error.message)) : p.ok(m.result);
        };
        ws.onclose = () => pending.forEach((p) => p.fail(new Error("Browser closed")));
        const send = (method, params = {}, sessionId) =>
          new Promise((ok, fail) => {
            const msg = { id: ++id, method, params };
            if (sessionId) msg.sessionId = sessionId;
            pending.set(msg.id, { ok, fail });
            ws.send(JSON.stringify(msg));
          });
        return { send, close: () => ws.close() };
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error("Browser didn't start");
  }

  // Opens url in a tab and returns the page body once it has loaded something other than a bot check.
  async function openPage(cdp, ua, url) {
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Network.setUserAgentOverride", { userAgent: ua }, sessionId);
    await cdp.send("Page.navigate", { url }, sessionId);
    const evaluate = async (expression) =>
      (await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId))
        .result?.value;
    const until = Date.now() + 25000;
    let body = "";
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 800));
      body = (await evaluate("document.body ? document.body.innerText : ''").catch(() => "")) || "";
      if (body && !/Just a moment|Verify you are human|checking your browser/i.test(body)) break;
    }
    return { body, evaluate };
  }

  const json = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  };

  async function readClaude(cdp, ua) {
    const site = SITES.claude;
    const orgs = json((await openPage(cdp, ua, `${site.base}/api/organizations`)).body);
    if (!Array.isArray(orgs)) return { state: "signed-out", message: "Not connected to Claude" };
    const org = orgs.find((o) => (o.capabilities || []).includes("chat")) || orgs[0];
    if (!org?.uuid) return { state: "signed-out", message: "Not connected to Claude" };
    const usage = json((await openPage(cdp, ua, `${site.base}/api/organizations/${org.uuid}/usage`)).body);
    const windows = normalizeClaudeUsage(usage);
    if (!windows.length) return { state: "error", message: "Claude didn't return usage" };
    return { state: "ok", via: "Browser", windows };
  }

  async function readGpt(cdp, ua) {
    const site = SITES.gpt;
    const page = await openPage(cdp, ua, `${site.base}/api/auth/session`);
    const session = json(page.body);
    if (!session?.accessToken) return { state: "signed-out", message: "Not connected to ChatGPT" };
    const headers = { Authorization: `Bearer ${session.accessToken}` };
    if (session.account?.id) headers["ChatGPT-Account-Id"] = session.account.id;
    const raw = await page.evaluate(
      `fetch(${JSON.stringify(site.base + "/backend-api/wham/usage")}, {headers: ${JSON.stringify(headers)}}).then(r => r.text())`,
    );
    const { plan, windows } = normalizeCodexUsage(json(raw));
    if (!windows.length) return { state: "error", message: "ChatGPT didn't return usage" };
    return { state: "ok", via: "Browser", plan, windows };
  }

  // Reads the given sites ('claude', 'gpt') in one invisible browser session.
  async function read(ids) {
    if (!browser) return Object.fromEntries(ids.map((id) => [id, { state: "absent", message: "Chrome or Edge not found" }]));
    if (running?.kind === "signin") return {};
    await stopRunning();
    try {
      fs.rmSync(path.join(profileDir, "DevToolsActivePort"), { force: true });
    } catch {}
    const proc = launch(["--headless=new", "--remote-debugging-port=0", "--mute-audio", "about:blank"], "read");
    let cdp;
    const out = {};
    try {
      cdp = await devtools(proc);
      const ua = (await cdp.send("Browser.getVersion")).userAgent.replace(/HeadlessChrome/g, "Chrome");
      for (const id of ids) {
        try {
          out[id] = await (id === "claude" ? readClaude : readGpt)(cdp, ua);
        } catch (e) {
          out[id] = { state: "error", message: e.message };
        }
      }
    } catch (e) {
      // Cancelled by a sign-in, or the browser failed to start.
      if (running?.kind !== "signin") for (const id of ids) out[id] ??= { state: "error", message: e.message };
    } finally {
      try {
        await cdp?.send("Browser.close");
      } catch {}
      cdp?.close();
      setTimeout(() => {
        if (proc.exitCode === null) proc.kill();
      }, 3000);
    }
    return out;
  }

  // Opens the sign-in page in a normal browser window; resolves when the user closes it.
  async function connect(id) {
    if (!browser) throw new Error("Chrome or Edge not found");
    await stopRunning(); // never wait behind a background read
    const extra = ["--new-window", SITES[id].signIn];
    if (process.env.HEADROOM_SIGNIN_DEBUG_PORT) extra.unshift(`--remote-debugging-port=${process.env.HEADROOM_SIGNIN_DEBUG_PORT}`);
    const proc = launch(extra, "signin");
    await exited(proc);
  }

  async function disconnect(id) {
    if (!browser) return;
    if (running?.kind === "signin") return;
    await stopRunning();
    try {
      fs.rmSync(path.join(profileDir, "DevToolsActivePort"), { force: true });
    } catch {}
    const proc = launch(["--headless=new", "--remote-debugging-port=0", "about:blank"], "read");
    const cdp = await devtools(proc);
    try {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
      const { cookies } = await cdp.send("Storage.getCookies");
      for (const c of cookies)
        if (SITES[id].cookieDomain.test(c.domain.replace(/^\./, "")))
          await cdp.send("Network.deleteCookies", { name: c.name, domain: c.domain, path: c.path }, sessionId);
    } finally {
      await cdp.send("Browser.close").catch(() => {});
      cdp.close();
    }
  }

  return {
    available: !!browser,
    browserName: browser?.name || null,
    read,
    connect,
    disconnect,
    isSigningIn: () => running?.kind === "signin",
  };
}

module.exports = { createWeb, findBrowser };
