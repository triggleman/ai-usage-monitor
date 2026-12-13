// Keeps the usage state fresh: plan limits, Claude Code logs and API spend each refresh on their
// own timer, and every change is pushed to the windows.
const { fetchClaude } = require("./sources/claude");
const { fetchCodex } = require("./sources/codex");
const { scanClaudeCode } = require("./sources/claudeCode");
const { fetchSpend } = require("./sources/apiSpend");

const MIN = 60000;
const EVERY = { limits: 2 * MIN, web: 5 * MIN, code: 1 * MIN, spend: 30 * MIN };

function createEngine({ store, web, notify, log }) {
  const state = {
    claude: { state: "loading" },
    gpt: { state: "loading" },
    code: { state: "loading" },
    spend: {},
    web: { available: web.available, browser: web.browserName, signingIn: null },
    updatedAt: null,
  };
  const subs = new Set();
  const emit = () => {
    state.updatedAt = Date.now();
    subs.forEach((f) => f(state));
  };
  let lastWeb = 0;
  const alerted = {}; // window key -> highest threshold already notified

  function checkAlerts(provider, result) {
    if (result.state !== "ok" || !store.get().notify) return;
    for (const w of result.windows) {
      const key = `${provider}:${w.id}`;
      const level = w.used >= 95 ? 95 : w.used >= 80 ? 80 : 0;
      if (level === 0 || w.used < 50) alerted[key] = 0;
      if (level > (alerted[key] || 0)) {
        alerted[key] = level;
        notify(`${provider === "claude" ? "Claude" : "ChatGPT"} ${w.label.toLowerCase()} limit: ${Math.round(w.used)}% used`);
      }
    }
  }

  async function refreshLimits({ forceWeb = false } = {}) {
    const s = store.get();
    const plan = {};
    const webIds = [];
    for (const [id, source, direct] of [
      ["claude", s.claudeSource, fetchClaude],
      ["gpt", s.gptSource, fetchCodex],
    ]) {
      if (source === "off") {
        plan[id] = { state: "off" };
        continue;
      }
      if (source !== "browser") {
        try {
          plan[id] = await direct();
        } catch (e) {
          plan[id] = { state: "error", message: e.message };
        }
        if (plan[id].state === "ok" || source === "code") continue;
      }
      if (s.webConnected[id] || source === "browser") webIds.push(id);
    }
    const webDue = forceWeb || Date.now() - lastWeb >= EVERY.web;
    if (webIds.length && web.available && webDue && !web.isSigningIn()) {
      lastWeb = Date.now();
      const results = await web.read(webIds);
      for (const id of webIds) if (results[id]) plan[id] = results[id];
    }
    for (const id of ["claude", "gpt"]) {
      const r = plan[id];
      if (!r) continue; // web read skipped this round: keep the last result
      if (r.state === "ok") state[id] = { ...r, at: Date.now() };
      else if (state[id].state === "ok" && r.state === "error") state[id] = { ...state[id], stale: r.message };
      else state[id] = { ...r, at: Date.now() };
      checkAlerts(id, state[id]);
    }
    emit();
  }

  async function refreshCode() {
    if (!store.get().showCode) return;
    try {
      state.code = { ...(await scanClaudeCode()), at: Date.now() };
    } catch (e) {
      state.code = { state: "error", message: e.message };
    }
    emit();
  }

  async function refreshSpend() {
    if (!store.get().showSpend) return;
    const keys = { anthropic: store.getSecret("anthropicAdmin"), openai: store.getSecret("openaiAdmin") };
    try {
      state.spend = { ...(await fetchSpend(keys)), at: Date.now() };
    } catch (e) {
      state.spend = { error: e.message };
    }
    emit();
  }

  // Serialise each job so a slow refresh never overlaps with the next one.
  const guard = (fn) => {
    let running = null;
    return (...a) => (running ??= fn(...a).catch((e) => log(`refresh failed: ${e.stack || e}`)).finally(() => (running = null)));
  };
  const limits = guard(refreshLimits),
    code = guard(refreshCode),
    spend = guard(refreshSpend);

  const timers = [];
  function start() {
    limits();
    code();
    spend();
    timers.push(setInterval(limits, EVERY.limits), setInterval(code, EVERY.code), setInterval(spend, EVERY.spend));
  }

  async function connect(id) {
    state.web.signingIn = id;
    emit();
    try {
      await web.connect(id);
      const results = await web.read([id]);
      if (results[id]?.state === "ok") {
        store.set({ webConnected: { ...store.get().webConnected, [id]: true } });
        state[id] = { ...results[id], at: Date.now() };
      } else if (results[id]) state[id] = { ...results[id], at: Date.now() };
    } catch (e) {
      state[id] = { state: "error", message: e.message, at: Date.now() };
    } finally {
      state.web.signingIn = null;
      emit();
    }
  }

  async function disconnect(id) {
    store.set({ webConnected: { ...store.get().webConnected, [id]: false } });
    try {
      await web.disconnect(id);
    } catch (e) {
      log(`disconnect failed: ${e.message}`);
    }
    await refreshLimits();
  }

  return {
    state,
    subscribe: (f) => subs.add(f),
    start,
    stop: () => timers.forEach(clearInterval),
    refreshAll: () => Promise.all([refreshLimits({ forceWeb: true }), code(), spend()]),
    refreshSpend: spend,
    refreshCode: code,
    connect,
    disconnect,
  };
}

module.exports = { createEngine };
