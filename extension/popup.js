const $ = (id) => document.getElementById(id);
async function show() {
  const s = await chrome.storage.local.get(["token", "status"]);
  $("status").textContent = s.status || (s.token ? "Key saved" : "Not paired");
}
async function refresh() {
  const tabs = await chrome.tabs.query({ url: ["https://chatgpt.com/*", "https://claude.ai/*"] });
  await Promise.allSettled(tabs.map((t) => chrome.tabs.sendMessage(t.id, { type: "refresh" })));
  await show();
}
$("save").onclick = async () => {
  const token = $("token").value.trim();
  try {
    const r = await fetch("http://127.0.0.1:17642/ping", {
      headers: { Authorization: "Bearer " + token },
    });
    if (!r.ok) throw Error();
    await chrome.storage.local.set({ token, status: "Paired successfully" });
    $("token").value = "";
    await refresh();
  } catch {
    $("status").textContent = "Pairing failed: check key and desktop app";
  }
};
$("clear").onclick = async () => {
  await chrome.storage.local.remove(["token", "status"]);
  show();
};
$("refresh").onclick = refresh;
show();
