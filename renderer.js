const $ = (id) => document.getElementById(id),
  api = window.monitor;
const names = {
  gpt: "ChatGPT 5-hour",
  gptWeekly: "ChatGPT weekly",
  claude: "Claude session",
  weekly: "Claude weekly",
};
const defs = [
  ["gpt", "5-hour", "#55d6ad"],
  ["gptWeekly", "Weekly", "#55d6ad"],
  ["claude", "Session", "#e49a78"],
  ["weekly", "Weekly", "#e49a78"],
];
const FRESH = 6 * 60 * 1000; // app reads every 2 min; data older than this falls back to manual
let accounts = {};
let state = {},
  live = {},
  editing,
  info = {},
  mode = "full";
const save = () => api.save(state);
function countdown(t) {
  if (!t) return "Reset unknown";
  let m = Math.ceil((Date.parse(t) - Date.now()) / 60000);
  if (!Number.isFinite(m)) return "Reset unknown";
  if (m <= 0) return "Reset due";
  return `${m >= 1440 ? Math.floor(m / 1440) + "d " : ""}${Math.floor((m % 1440) / 60)}h ${m % 60}m`;
}
let lastTaskbarRender = "";
function render() {
  const signature = JSON.stringify([
    mode,
    state.lightTheme,
    state.dockStyle,
    state.remaining,
    state.dockFont,
    state.dockLogo,
    state.dockBar,
    defs.map(([id]) => {
      const v = live[id] || state[id] || {};
      return [v.percent, countdown(v.reset), !!live[id]];
    }),
  ]);
  if (mode === "taskbar" && signature === lastTaskbarRender) return;
  lastTaskbarRender = signature;
  document.body.className =
    mode +
    (state.lightTheme ? " light" : "") +
    " dock-" +
    (["transparent", "native", "glass"].includes(state.dockStyle)
      ? state.dockStyle
      : "transparent");
  for (const [key, css, def, min, max] of [
    ["dockFont", "--dock-font", 12, 10, 16],
    ["dockLogo", "--dock-logo", 26, 18, 36],
    ["dockBar", "--dock-bar", 4, 2, 7],
  ])
    document.body.style.setProperty(
      css,
      Math.max(min, Math.min(max, Number(state[key]) || def)) + "px",
    );
  $("meters").replaceChildren();
  const alerts = [];
  for (let group = 0; group < 2; group++) {
    const provider = document.createElement("section");
    provider.className = "provider";
    const key = group ? "claude" : "gpt",
      fresh = info[key] && Date.now() - info[key].at < FRESH;
    const acct = accounts[key] || {},
      synced = fresh && Object.keys(info[key].metrics).length,
      needsSignIn = !synced && ["signed-out", "not-found"].includes(acct.state);
    provider.innerHTML = `<div class="providerhead"><b>${group ? "Claude" : "ChatGPT"}</b><img class="providerlogo" src="${group ? "claude" : "gpt"}.svg" alt="${group ? "Claude" : "ChatGPT"}"><span class="status${synced ? " ok" : ""}">${synced ? "● Synced" : acct.state === "reading" ? "◌ Reading…" : acct.state === "signing-in" ? "◌ Signing in…" : "○ Waiting"}</span>${needsSignIn ? `<button class="signin" data-id="${key}">Sign in</button>` : ""}</div><div class="items"></div>`;
    provider.querySelector(".signin")?.addEventListener("click", (e) => {
      e.stopPropagation();
      api.signIn(key);
    });
    for (const [id, name, color] of defs.slice(group * 2, group * 2 + 2)) {
      const v = live[id] || state[id] || {},
        p = v.percent,
        known = Number.isFinite(p) && p >= 0 && p <= 100,
        display = known ? (state.remaining === false ? p : 100 - p) : null,
        c = known && p >= 90 ? "#ff7777" : known && p >= 75 ? "#ffc075" : color;
      const el = document.createElement("article");
      el.className = "meter";
      const ring = mode === "full" && state.rings !== false;
      const label = `<span class="label">${mode === "taskbar" ? (name === "Weekly" ? "WK" : "5H") : name}</span>`,
        val = `<span class="value" style="color:${c}">${display == null ? "—" : display + "%"}</span>`,
        bar = `<div class="bar"><div class="fill" style="width:${display ?? 0}%;background:${c}"></div></div>`;
      el.innerHTML = ring
        ? `<div class="ring" style="--c:${c};--p:${display ?? 0}%"><span>${display == null ? "—" : display + "%"}<small>${display == null ? "" : state.remaining === false ? "used" : "left"}</small></span></div>${label}`
        : label + bar + val;
      const detail = document.createElement("div");
      detail.className = "reset";
      detail.textContent =
        (live[id] ? "Live" : known ? "Manual" : "Unknown") + " · " + countdown(v.reset);
      el.title = detail.textContent;
      el.append(detail);
      const edit = document.createElement("button");
      edit.className = "edit";
      edit.textContent = "✎";
      edit.onclick = () => {
        editing = id;
        $("editTitle").textContent = name;
        $("percent").value = known ? p : "";
        // Prefill the saved reset (as local time) so saving a new percent doesn't wipe it.
        const r = Date.parse(v.reset);
        $("reset").value = Number.isFinite(r)
          ? new Date(r - new Date(r).getTimezoneOffset() * 60000).toISOString().slice(0, 16)
          : "";
        $("edit").showModal();
      };
      el.append(edit);
      if (mode === "taskbar") {
        el.title =
          name +
          " · " +
          (display == null
            ? "Unknown"
            : display + "% " + (state.remaining === false ? "used" : "left")) +
          " · " +
          detail.textContent;
      }
      provider.querySelector(".items").append(el);
      if (known && p >= 75 && (!v.reset || Date.parse(v.reset) > Date.now()))
        alerts.push(`${group ? "Claude" : "GPT"} ${name}: ${p}% used`);
    }
    $("meters").append(provider);
  }
  $("warning").textContent = alerts.join(" · ");
  renderHistory();
}
function renderHistory() {
  const root = $("history");
  root.replaceChildren();
  for (const [id, name, c] of defs) {
    const points = (state.history?.[id] || []).filter((x) => x.at > Date.now() - 604800000);
    const el = document.createElement("div");
    el.className = "hist";
    const label = document.createElement("small");
    label.textContent = (id.startsWith("gpt") ? "GPT " : "Claude ") + name + " · used";
    el.append(label);
    if (points.length < 2) {
      const t = document.createElement("div");
      t.textContent = "Collecting samples…";
      el.append(t);
    } else {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 140 36");
      const line = document.createElementNS(svg.namespaceURI, "polyline");
      line.setAttribute(
        "points",
        points
          .map(
            (x) => `${Math.max(0, 140 * (1 - (Date.now() - x.at) / 604800000))},${35 - x.p * 0.34}`,
          )
          .join(" "),
      );
      line.setAttribute("stroke", c);
      line.setAttribute("fill", "none");
      line.setAttribute("stroke-width", "2");
      svg.append(line);
      el.append(svg);
    }
    root.append(el);
  }
}
// Settings > Accounts: show whether each built-in sign-in is working.
function renderAccounts() {
  for (const id of ["claude", "gpt"]) {
    const a = accounts[id] || {},
      fresh = info[id] && Date.now() - info[id].at < FRESH;
    const label = fresh
      ? "✓ Connected"
      : a.state === "reading"
        ? "Checking…"
        : a.state === "signing-in"
          ? "Signing in…"
          : a.message || "Not signed in";
    const el = document.getElementById(id + "Account");
    if (el) el.textContent = label;
  }
}
async function sync() {
  try {
    state.lightTheme = !(await api.theme());
    const s = await api.syncStatus();
    info = s.data;
    accounts = s.accounts || {};
    renderAccounts();
    live = {};
    let changed = false;
    state.history ??= {};
    state.alerts ??= {};
    for (const k of ["gpt", "claude"])
      if (info[k] && Date.now() - info[k].at < FRESH)
        for (const [id, v] of Object.entries(info[k].metrics)) {
          live[id] = v;
          const h = (state.history[id] ??= []);
          const last = h.at(-1);
          if (!last || info[k].at - last.at >= 900000) {
            h.push({ at: info[k].at, p: v.percent });
            state.history[id] = h.filter((x) => x.at > Date.now() - 604800000).slice(-700);
            changed = true;
          }
          const tier = v.percent >= 100 ? 100 : v.percent >= 90 ? 90 : v.percent >= 75 ? 75 : 0;
          const prev = state.alerts[id] || 0;
          if (tier !== prev) {
            state.alerts[id] = tier;
            changed = true;
            if (tier > prev && state.notifications !== false)
              await api.notify(`${names[id] || id}: ${v.percent}% used`);
          }
        }
    if (changed) await save();
    const text = s.error
      ? s.error === "EADDRINUSE"
        ? "Bridge port 17642 is in use. Quit any older AI Usage Monitor from the tray, then restart."
        : "Bridge error: " + s.error
      : ["gpt", "claude"]
          .map(
            (k) =>
              `${k === "gpt" ? "ChatGPT" : "Claude"}: ${info[k] ? "updated " + new Date(info[k].at).toLocaleTimeString() : accounts[k]?.message || "waiting"}`,
          )
          .join(" | ");
    $("syncStatus").textContent = text;
    $("diagnostic").textContent = text;
    render();
  } catch (e) {
    $("diagnostic").textContent = "Sync error: " + e.message;
  }
}
async function scan() {
  try {
    const r = await api.scan();
    $("code").textContent =
      r.error ||
      `Today: ${r.requests} records · ${r.input.toLocaleString()} input · ${r.output.toLocaleString()} output · ${r.cache.toLocaleString()} cache tokens`;
  } catch {
    $("code").textContent = "Local scan failed";
  }
}
async function setMode(v) {
  mode = v;
  state.mode = v;
  $("mode").value = v;
  await save();
  await api.mode(v);
  render();
}
async function init() {
  state = await api.load();
  mode = ["full", "compact", "micro", "taskbar"].includes(state.mode) ? state.mode : "full";
  $("mode").value = mode;
  const displays = await api.displays();
  $("dockDisplay").add(new Option("Primary monitor", ""));
  for (const d of displays) $("dockDisplay").add(new Option(d.label, d.id));
  $("dockDisplay").value = state.dockDisplay || "";
  $("dockOffset").value = state.dockOffset ?? 150;
  $("dockY").value = state.dockY ?? 0;
  if (!state.dockLayout152) {
    if (state.dockWidth == null || state.dockWidth === 260) state.dockWidth = 380;
    state.dockLayout152 = true;
    await save();
  }
  $("dockWidth").value = state.dockWidth ?? 380;
  $("dockFont").value = state.dockFont ?? 12;
  $("dockLogo").value = state.dockLogo ?? 26;
  $("dockBar").value = state.dockBar ?? 4;
  $("dockStyle").value = state.dockStyle || "transparent";
  for (const k of [
    "dockDisplay",
    "dockOffset",
    "dockY",
    "dockWidth",
    "dockStyle",
    "dockFont",
    "dockLogo",
    "dockBar",
  ])
    $(k).onchange = async () => {
      state[k] = ["dockOffset", "dockY", "dockWidth", "dockFont", "dockLogo", "dockBar"].includes(k)
        ? Number($(k).value)
        : $(k).value;
      await save();
      render();
    };
  $("meters").onclick = () => {
    if (mode === "taskbar") setMode("full");
  };
  $("opacity").value = state.opacity || 1;
  for (const k of ["top", "remaining", "rings", "notifications", "lock"]) {
    $(k).checked = k === "lock" ? !!state[k] : state[k] !== false;
    $(k).onchange = async () => {
      state[k] = $(k).checked;
      if (k === "lock") await api.lock(state[k]);
      await save();
      render();
    };
  }
  await api.lock(!!state.lock);
  $("opacity").oninput = () => {
    state.opacity = Number($("opacity").value);
    save();
  };
  $("cycle").onclick = () =>
    setMode(
      ["full", "compact", "micro", "taskbar"][
        (["full", "compact", "micro", "taskbar"].indexOf(mode) + 1) % 4
      ],
    );
  $("mode").onchange = () => {
    const v = $("mode").value;
    $("prefs").close();
    setMode(v);
  };
  $("settings").onclick = async () => {
    if (mode !== "full") await setMode("full");
    $("prefs").showModal();
  };
  $("closePrefs").onclick = () => {
    $("pairKey").hidden = true;
    $("pairKey").value = "";
    $("prefs").close();
  };
  $("hide").onclick = api.hide;
  $("snap").onclick = api.snap;
  $("through").onclick = () => {
    $("prefs").close();
    api.through(true);
  };
  for (const id of ["claude", "gpt"]) {
    $(id + "SignIn").onclick = () => api.signIn(id);
    $(id + "SignOut").onclick = async () => {
      await api.signOut(id);
      sync();
    };
  }
  const showMethod = (m) => {
    $("browserOption").textContent = m.browser
      ? `${m.browser} (recommended)`
      : "Your browser (Chrome or Edge not found)";
    $("browserOption").disabled = !m.browser;
    $("signInMethod").value = m.method;
    $("signInHelp").textContent =
      m.method === "browser"
        ? `Sign-in opens ${m.browser} with a separate profile just for this app (your normal browser isn't touched). Sign in, then close that window. Usage is then read in the background.`
        : "Sign-in opens inside the app. Google sign-in is blocked here; use email or another option.";
  };
  showMethod(await api.signInMethod());
  $("signInMethod").onchange = async () => showMethod(await api.signInMethod($("signInMethod").value));
  $("autostart").checked = await api.autostart();
  $("autostart").onchange = () => api.autostart($("autostart").checked);
  $("version").textContent = "v" + (await api.version());
  $("pair").onclick = async () => {
    const s = await api.syncStatus();
    $("pairKey").hidden = false;
    $("pairKey").value = s.token;
    $("pairKey").select();
  };
  $("copy").onclick = async () => {
    const s = await api.syncStatus();
    try {
      await navigator.clipboard.writeText(s.token);
      $("diagnostic").textContent = "Pairing key copied";
    } catch {
      $("pairKey").hidden = false;
      $("pairKey").value = s.token;
      $("pairKey").select();
    }
  };
  $("manualSync").onclick = async () => {
    $("diagnostic").textContent = "Reading usage pages…";
    await api.readNow();
    sync();
  };
  $("refresh").onclick = scan;
  $("clearHistory").onclick = async () => {
    if (confirm("Clear local usage history?")) {
      state.history = {};
      await save();
      render();
    }
  };
  $("cancel").onclick = () => $("edit").close();
  $("entry").onsubmit = async (e) => {
    e.preventDefault();
    const raw = $("percent").value.trim();
    // A blank percent clears the manual entry instead of saving it as 0%.
    if (raw === "") delete state[editing];
    else
      state[editing] = {
        percent: Math.max(0, Math.min(100, Number(raw))),
        reset: $("reset").value,
      };
    await save();
    $("edit").close();
    render();
  };
  render();
  await sync();
  scan();
  setInterval(sync, 5000);
  setInterval(scan, 120000);
}
init().catch((e) => {
  $("syncStatus").textContent = "Startup error: " + e.message;
});
