// "Sign in with your browser": uses the user's installed Chrome or Edge with a separate profile that
// belongs to this app (it never touches the user's normal browser profile).
// - Sign-in opens a normal browser window with no automation attached, so Google and others treat
//   it like any browser. The user signs in and closes the window.
// - Reading starts the same browser invisibly (headless) on that profile, opens the usage pages,
//   reads the page text over the DevTools protocol, and closes it again.
const { app } = require("electron");
const fs = require("fs"),
  path = require("path"),
  { spawn } = require("child_process");

function findBrowser() {
  const env = process.env,
    list = [];
  if (process.platform === "win32") {
    for (const base of [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean))
      list.push(["Google Chrome", path.join(base, "Google", "Chrome", "Application", "chrome.exe")]);
    for (const base of [env["PROGRAMFILES(X86)"], env.PROGRAMFILES, env.LOCALAPPDATA].filter(Boolean))
      list.push(["Microsoft Edge", path.join(base, "Microsoft", "Edge", "Application", "msedge.exe")]);
    for (const base of [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean))
      list.push(["Brave", path.join(base, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")]);
  } else if (process.platform === "darwin") {
    list.push(["Google Chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]);
    list.push(["Microsoft Edge", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]);
  } else {
    for (const p of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"])
      list.push([p, path.join("/usr/bin", p)]);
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

const profileDir = () => path.join(app.getPath("userData"), "browser-profile");

function launch(browser, extra) {
  const dir = profileDir();
  fs.mkdirSync(dir, { recursive: true });
  const args = [
    `--user-data-dir=${dir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=Translate,ChromeWhatsNewUI",
    ...extra,
  ];
  if (process.getuid?.() === 0) args.push("--no-sandbox"); // Linux root (developer testing only)
  return spawn(browser.path, args, { stdio: "ignore", windowsHide: false });
}

// Minimal DevTools protocol client over the WebSocket the browser opens on localhost.
async function connect(proc) {
  const file = path.join(profileDir(), "DevToolsActivePort");
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw new Error("Browser closed before it was ready");
    try {
      const [port, wsPath] = fs.readFileSync(file, "utf8").trim().split("\n");
      if (port && wsPath) {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
        await new Promise((ok, fail) => {
          ws.onopen = ok;
          ws.onerror = () => fail(new Error("Could not connect to the browser"));
        });
        let id = 0;
        const pending = new Map();
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data);
          const p = pending.get(m.id);
          if (p) {
            pending.delete(m.id);
            m.error ? p.fail(new Error(m.error.message)) : p.ok(m.result);
          }
        };
        const send = (method, params = {}, sessionId) =>
          new Promise((ok, fail) => {
            const msg = { id: ++id, method, params };
            if (sessionId) msg.sessionId = sessionId;
            pending.set(msg.id, { ok, fail });
            ws.send(JSON.stringify(msg));
          });
        return { send, close: () => ws.close() };
      }
    } catch (e) {
      if (e.message === "Could not connect to the browser") throw e;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Browser didn't start");
}

function kill(proc) {
  if (proc && proc.exitCode === null) {
    try {
      proc.kill();
    } catch {}
  }
}

// Runs fn(cdp) inside an invisible browser on the app's profile, then shuts the browser down.
async function withBrowser(browser, fn, { visible = false } = {}) {
  try {
    fs.rmSync(path.join(profileDir(), "DevToolsActivePort"), { force: true });
  } catch {}
  const proc = launch(browser, [
    "--remote-debugging-port=0",
    visible ? "--window-position=-32000,-32000" : "--headless=new",
    "--window-size=1200,900",
    "--mute-audio",
    "about:blank",
  ]);
  let cdp;
  try {
    cdp = await connect(proc);
    const { userAgent } = await cdp.send("Browser.getVersion");
    const ua = userAgent.replace(/HeadlessChrome/g, "Chrome");
    const page = async (url) => {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
      await cdp.send("Network.setUserAgentOverride", { userAgent: ua }, sessionId);
      if (url) await cdp.send("Page.navigate", { url }, sessionId);
      const evaluate = (expression) =>
        cdp
          .send("Runtime.evaluate", { expression, returnByValue: true }, sessionId)
          .then((r) => r.result?.value)
          .catch(() => undefined);
      const navigate = (u) => cdp.send("Page.navigate", { url: u }, sessionId).catch(() => {});
      return { sessionId, evaluate, navigate };
    };
    return await fn({ cdp, page });
  } finally {
    try {
      await cdp?.send("Browser.close");
    } catch {}
    cdp?.close();
    setTimeout(() => kill(proc), 3000);
    await new Promise((r) => (proc.exitCode !== null ? r() : proc.once("exit", r)));
  }
}

// Opens a normal window (no automation) for the user to sign in. Resolves when they close it.
function openForSignIn(browser, url) {
  const extra = ["--new-window", url];
  // Developer testing only: lets the test harness drive the sign-in window.
  if (!app.isPackaged && process.env.AUM_SIGNIN_DEBUG_PORT)
    extra.unshift(`--remote-debugging-port=${process.env.AUM_SIGNIN_DEBUG_PORT}`);
  const proc = launch(browser, extra);
  return { proc, done: new Promise((r) => proc.once("exit", r)) };
}

module.exports = { findBrowser, withBrowser, openForSignIn, profileDir };
