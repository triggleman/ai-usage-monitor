const hr = window.headroom;
const q = (s, root = document) => root.querySelector(s);
const qa = (s, root = document) => [...root.querySelectorAll(s)];
let state = null;

const SOURCE_HINT = {
  claude: {
    absent: "Claude Code isn't signed in on this PC. Connect with your browser instead, or install Claude Code.",
    expired: "Claude Code's sign-in has expired. Open Claude Code once and it refreshes by itself.",
  },
  gpt: {
    absent: "Codex isn't signed in with ChatGPT on this PC. Connect with your browser instead, or install the Codex CLI.",
    expired: "Codex's sign-in has expired. Run codex once and it refreshes by itself.",
  },
};

function renderConn(id, s) {
  const box = q(`#conn-${id}`);
  const r = s[id];
  const status = q(".status", box);
  const hint = q(".hint", box);
  const signingIn = s.web.signingIn === id;
  status.className = `status${r.state === "ok" ? " ok" : ""}`;
  status.textContent = signingIn
    ? `Waiting for you to sign in and close ${s.web.browser}…`
    : r.state === "ok"
      ? `✓ Connected via ${r.via}${r.plan ? ` · ${fmt.plan(r.plan)}` : ""}`
      : r.state === "off"
        ? "Hidden"
        : r.state === "loading"
          ? "Checking…"
          : "Not connected";
  hint.textContent = r.state === "ok" || r.state === "off" ? "" : SOURCE_HINT[id][r.state] || r.message || "";
  const connect = q(".connect", box),
    disconnect = q(".disconnect", box);
  // Only offer the browser when it's needed: not connected, or browser chosen as the source.
  const source = s.settings[id === "claude" ? "claudeSource" : "gptSource"];
  connect.hidden =
    !s.web.available || source === "off" || source === "code" || s.settings.webConnected[id] ||
    (r.state === "ok" && r.via !== "Browser");
  connect.textContent = s.web.browser ? `Connect with ${s.web.browser}` : "Connect with browser";
  connect.disabled = !!s.web.signingIn;
  disconnect.hidden = !s.settings.webConnected[id];
}

function render(s) {
  state = s;
  document.body.className = `settings theme-${s.theme.app}`;
  renderConn("claude", s);
  renderConn("gpt", s);
  for (const input of qa("[data-setting]")) {
    if (document.activeElement === input) continue;
    const v = s.settings[input.dataset.setting];
    if (input.type === "checkbox") input.checked = !!v;
    else input.value = v;
  }
  for (const box of qa(".key")) {
    const name = box.dataset.key,
      id = name === "anthropicAdmin" ? "anthropic" : "openai";
    const has = s.keys[id],
      r = s.spend?.[id];
    q("input", box).placeholder = has ? "•••••••• saved" : name === "anthropicAdmin" ? "sk-ant-admin…" : "sk-admin-…";
    q(".clear", box).hidden = !has;
    const st = q(".status", box);
    st.className = `status small${r?.state === "ok" ? " ok" : ""}`;
    st.textContent = !has
      ? ""
      : r?.state === "ok"
        ? `✓ Working · ${fmt.money(r.month)} this month`
        : r?.state === "expired"
          ? "The key was rejected. Make sure it's an admin key."
          : r?.message || "Checking…";
  }
  const pick = q("#screenPick");
  const opts = s.displays.map((d) => `${d.id}|${d.label}`).join("\n");
  if (pick.dataset.opts !== opts) {
    pick.dataset.opts = opts;
    pick.replaceChildren(...s.displays.map((d) => new Option(d.label, d.id)));
  }
  pick.value = s.settings.screen && s.displays.some((d) => d.id === s.settings.screen)
    ? s.settings.screen
    : (s.displays.find((d) => d.label.endsWith("(main)")) || s.displays[0])?.id;
  pick.closest("label").hidden = s.displays.length < 2;
  for (const row of qa(".iconrow")) {
    const id = row.dataset.icon;
    const prev = q(".preview", row);
    prev.replaceChildren();
    if (s.icons[id]) {
      const img = document.createElement("img");
      img.src = s.icons[id];
      prev.append(img);
    } else prev.append(Object.assign(document.createElement("span"), { className: `mono ${id}`, textContent: id === "claude" ? "C" : "G" }));
    q(".reset", row).hidden = !s.icons[id];
  }
  q("#stripScaleVal").textContent = `${Math.round((s.settings.stripScale || 1) * 100)}%`;
  q("#cardScaleVal").textContent = `${Math.round((s.settings.cardScale || 1) * 100)}%`;
  q("#cornerPick").hidden = s.settings.mode !== "corner";
  q("#modeHint").textContent =
    s.settings.mode === "taskbar"
      ? "Click the strip to open the full card. Drag it left or right to fit the empty space on your taskbar."
      : "Drag the card by its title to put it anywhere; pick a corner to snap it back.";
  q("#version").textContent = `Headroom ${s.version}`;
}

for (const input of qa("[data-setting]"))
  input.addEventListener(input.type === "range" ? "input" : "change", () => {
    const v = input.type === "checkbox" ? input.checked : input.type === "range" ? Number(input.value) : input.value;
    hr.set({ [input.dataset.setting]: v });
  });

for (const id of ["claude", "gpt"]) {
  q(`#conn-${id} .connect`).onclick = () => hr.connect(id);
  q(`#conn-${id} .disconnect`).onclick = () => hr.disconnect(id);
}

for (const box of qa(".key")) {
  const name = box.dataset.key;
  q(".save", box).onclick = async () => {
    const v = q("input", box).value.trim();
    if (!v) return;
    q(".status", box).textContent = "Checking…";
    try {
      await hr.setKey(name, v);
      q("input", box).value = "";
    } catch (e) {
      q(".status", box).textContent = `Couldn't save the key: ${String(e.message).replace(/^.*Error: /, "")}`;
    }
  };
  q(".clear", box).onclick = () => hr.setKey(name, "");
}

q("#screenPick").onchange = () => hr.set({ screen: q("#screenPick").value });
for (const row of qa(".iconrow")) {
  const id = row.dataset.icon;
  q(".pick", row).onclick = async () => {
    try {
      await hr.pickIcon(id);
    } catch (e) {
      alert(String(e.message).replace(/^.*Error: /, ""));
    }
  };
  q(".reset", row).onclick = () => hr.clearIcon(id);
}
for (const b of qa("[data-open]")) b.onclick = () => hr.open(b.dataset.open);
q("#diag").onclick = async () => {
  await hr.diagnostics();
  q("#diag").textContent = "Copied ✓";
  setTimeout(() => (q("#diag").textContent = "Copy diagnostics"), 2000);
};

hr.onState(render);
hr.state().then(render);
