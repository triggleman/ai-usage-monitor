async function sync() {
  if (!document.body) return;
  const provider = location.hostname === "claude.ai" ? "claude" : "gpt";
  const text = document.body.innerText;
  if (provider === "gpt" && !/Plan limits/i.test(text)) return;
  if (provider === "claude" && !/Plan usage limits/i.test(text)) return;
  const metrics = parseUsage(text, provider);
  try {
    await chrome.runtime.sendMessage({ type: "sync", payload: { provider, metrics } });
  } catch {}
}
sync();
setInterval(sync, 30000);
chrome.runtime.onMessage.addListener((m) => {
  if (m.type === "refresh") sync();
});
