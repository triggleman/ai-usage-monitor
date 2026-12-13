// Renders the card (view=panel) and the taskbar strip (view=strip) from the state the app pushes.
const hr = window.headroom;
const view = new URLSearchParams(location.search).get("view") || "panel";
const $ = (id) => document.getElementById(id);
const PROVIDERS = { claude: "Claude", gpt: "ChatGPT" };
let last = null;

// The provider's custom icon if the user picked one, otherwise a coloured mark.
function badge(id, s, fallback) {
  const url = s.icons?.[id];
  if (!url) return el("span", fallback, fallback === "mono" ? (id === "claude" ? "C" : "G") : null);
  const img = el("img", `logo ${fallback}-logo${s.iconDark?.[id] ? " dark-art" : ""}`);
  img.src = url;
  img.alt = "";
  return img;
}

function renderProvider(id, r, s) {
  const box = $(id);
  box.replaceChildren();
  box.className = `provider ${id}`;
  const source = s.settings[id === "claude" ? "claudeSource" : "gptSource"];
  if (source === "off") return (box.hidden = true);
  box.hidden = false;

  const head = el("div", "head");
  head.append(badge(id, s, "dot"), el("b", null, PROVIDERS[id]));
  if (r.plan) head.append(el("span", "pill", fmt.plan(r.plan)));
  head.append(el("span", "grow"));
  if (r.state === "ok") head.append(el("span", "muted small", `via ${r.via}`));
  box.append(head);

  if (r.state === "ok") {
    for (const w of r.windows) {
      const row = el("div", `limit ${fmt.level(w.used)}`);
      const top = el("div", "line");
      top.append(el("span", "label", w.label), el("span", "value", fmt.pct(w.used)));
      const track = el("div", "track");
      const fill = el("div", "fill");
      fill.style.width = `${w.used}%`;
      track.append(fill);
      const left = fmt.until(w.resetsAt);
      const reset = el(
        "div",
        "muted small",
        !left ? "Reset time unknown" : left === "now" ? "Resetting now" : left.includes("d ") ? `Resets ${fmt.when(w.resetsAt)}` : `Resets in ${left}`,
      );
      row.append(top, track, reset);
      box.append(row);
    }
    if (r.stale) box.append(el("div", "muted small", `Last update failed: ${r.stale}`));
    return;
  }

  if (r.state === "loading") return box.append(el("div", "muted", "Checking…"));
  const msg = el("div", "message");
  const signingIn = s.web.signingIn === id;
  msg.append(
    el(
      "div",
      "muted",
      signingIn
        ? `Sign in to ${PROVIDERS[id]} in the ${s.web.browser} window, then close it.`
        : r.message || "Not connected",
    ),
  );
  if (!signingIn && s.web.available) {
    const b = el("button", "primary small", `Connect with ${s.web.browser}`);
    b.onclick = () => hr.connect(id);
    msg.append(b);
  }
  box.append(msg);
}

function renderCode(c, s) {
  const box = $("code");
  box.replaceChildren();
  box.hidden = !s.settings.showCode || c.state === "absent";
  if (box.hidden) return;
  const head = el("div", "head");
  head.append(el("b", null, "Claude Code"), el("span", "grow"), el("span", "muted small", "today"));
  box.append(head);
  if (c.state !== "ok") return box.append(el("div", "muted small", c.message || "Reading logs…"));
  const big = el("div", "stat");
  big.append(el("span", "num", fmt.tokens(c.today.tokens)), el("span", "muted", " tokens"), el("span", "grow"));
  big.append(el("span", "num", fmt.money(c.today.cost)));
  box.append(big);
  box.append(el("div", "muted small", `7 days ${fmt.money(c.week.cost)} · 30 days ${fmt.money(c.month.cost)} at API prices`));
  // 14-day cost bars
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    days.push(c.daily[d] || 0);
  }
  const max = Math.max(...days, 0.01);
  const chart = el("div", "spark");
  chart.title = "Daily cost, last 14 days";
  for (const v of days) {
    const b = el("i");
    b.style.height = `${Math.max(2, (v / max) * 100)}%`;
    chart.append(b);
  }
  box.append(chart);
}

function renderSpend(sp, s) {
  const box = $("spend");
  box.replaceChildren();
  box.hidden = !s.settings.showSpend;
  if (box.hidden) return;
  const month = new Date().toLocaleString(undefined, { month: "long" });
  const head = el("div", "head");
  head.append(el("b", null, "API spend"), el("span", "grow"), el("span", "muted small", month));
  box.append(head);
  if (!s.keys.anthropic && !s.keys.openai) {
    const add = el("button", "link small", "Add admin keys in Settings to see API spend");
    add.onclick = () => hr.openSettings();
    return box.append(add);
  }
  for (const [id, name] of [
    ["anthropic", "Anthropic"],
    ["openai", "OpenAI"],
  ]) {
    if (!s.keys[id]) continue;
    const r = sp[id] || {};
    const row = el("div", "line");
    row.append(el("span", "label", name));
    row.append(
      r.state === "ok"
        ? el("span", "value", fmt.money(r.month))
        : el("span", "muted small", r.state === "expired" ? "key rejected" : r.message || "loading…"),
    );
    box.append(row);
  }
}

function renderPanel(s) {
  document.body.className = `panel theme-${s.theme.app}`;
  $("panel").hidden = false;
  $("panel").style.opacity = s.settings.opacity || 1;
  $("hide").title = s.settings.mode === "taskbar" ? "Close" : "Hide (find Headroom in the tray)";
  renderProvider("claude", s.claude, s);
  renderProvider("gpt", s.gpt, s);
  renderCode(s.code, s);
  renderSpend(s.spend, s);
  $("updated").textContent = s.updatedAt ? `Updated ${fmt.time(s.updatedAt)} · Headroom ${s.version}` : "";
  requestAnimationFrame(() => hr.panelSize(document.querySelector("#panel").getBoundingClientRect().height + 2));
}

function renderStrip(s) {
  document.body.className = `strip theme-${s.theme.taskbar}`;
  applyStripScale(s.settings.stripScale);
  const root = $("strip");
  root.hidden = false;
  root.replaceChildren();
  for (const id of ["claude", "gpt"]) {
    const r = s[id];
    if (s.settings[id === "claude" ? "claudeSource" : "gptSource"] === "off") continue;
    const g = el("div", `group ${id}`);
    if (s.icons?.[id] || s.settings.iconStyle === "letter") g.append(badge(id, s, "mono"));
    else g.append(el("span", "name", id === "claude" ? "Claude" : "GPT"));
    const rows = el("div", "rows");
    const windows = r.state === "ok" ? r.windows.slice(0, 2) : [];
    if (!windows.length) rows.append(el("span", "muted", r.state === "loading" ? "…" : "Not connected"));
    for (const w of windows) {
      const row = el("div", `row ${fmt.level(w.used)}`);
      const track = el("span", "track");
      const fill = el("span", "fill");
      fill.style.width = `${w.used}%`;
      track.append(fill);
      row.append(el("span", "tag", w.id === "session" ? "5h" : w.id === "week" ? "wk" : w.label.slice(0, 2)), track, el("span", "value", fmt.pct(w.used)));
      rows.append(row);
    }
    g.title = r.state === "ok"
      ? `${PROVIDERS[id]}\n${r.windows.map((w) => `${w.label}: ${fmt.pct(w.used)} used${fmt.until(w.resetsAt) ? `, resets in ${fmt.until(w.resetsAt)}` : ""}`).join("\n")}`
      : `${PROVIDERS[id]}: ${r.message || "not connected"}`;
    g.append(rows);
    root.append(g);
  }
  requestAnimationFrame(() => hr.stripSize(root.scrollWidth + 4));
}

// Strip size: bars, text and icons scale together, capped so two rows fit in the taskbar.
function applyStripScale(scale) {
  const fit = Math.max(0.6, (window.innerHeight - 6) / 34);
  const k = Math.min(scale || 1, fit);
  const st = document.body.style;
  st.setProperty("--strip-font", `${(11 * k).toFixed(1)}px`);
  st.setProperty("--strip-bar", `${Math.round(54 * (scale || 1))}px`);
  st.setProperty("--icon", `${Math.round(20 * k)}px`);
  st.setProperty("--strip-gap", `${Math.round(14 * k)}px`);
}

function render(s) {
  last = s;
  if (view === "strip") renderStrip(s);
  else renderPanel(s);
}

if (view === "panel") {
  $("refresh").onclick = async () => {
    $("refresh").classList.add("spin");
    await hr.refresh();
    $("refresh").classList.remove("spin");
  };
  $("settings").onclick = () => hr.openSettings();
  $("hide").onclick = () => hr.hidePanel();
  // Ctrl + mouse wheel resizes the card.
  window.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey || !last) return;
      e.preventDefault();
      hr.set({ cardScale: (last.settings.cardScale || 1) + (e.deltaY < 0 ? 0.05 : -0.05) });
    },
    { passive: false },
  );
} else {
  // Mouse wheel over the strip resizes it; right-click opens its menu.
  window.addEventListener(
    "wheel",
    (e) => {
      if (!last) return;
      e.preventDefault();
      hr.set({ stripScale: (last.settings.stripScale || 1) + (e.deltaY < 0 ? 0.05 : -0.05) });
    },
    { passive: false },
  );
  window.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    hr.stripMenu();
  });
  // Click opens the card; drag slides the strip along the taskbar.
  let downX = null,
    moved = false;
  window.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    downX = e.screenX;
    moved = false;
    e.target.setPointerCapture?.(e.pointerId);
  });
  window.addEventListener("pointermove", (e) => {
    if (downX === null) return;
    const dx = e.screenX - downX;
    if (Math.abs(dx) > 4) moved = true;
    if (moved) hr.stripDrag(dx, false);
  });
  window.addEventListener("pointerup", (e) => {
    if (downX === null) return;
    const dx = e.screenX - downX;
    downX = null;
    if (moved) hr.stripDrag(dx, true);
    else hr.togglePanel();
  });
}

hr.onState(render);
hr.state().then(render);
// Keep countdowns ticking between refreshes.
setInterval(() => last && render(last), 30000);
