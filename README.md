# AI Usage Monitor

A small always-on Windows overlay that shows how much of your **Claude** and **ChatGPT** plan limits you've used, with countdowns to each reset. Sign in once inside the app and it keeps itself up to date.

Made by ToadFx.

<img src="docs/overlay.png" alt="AI Usage Monitor overlay" width="320">

## Download

1. Go to **[Releases](https://github.com/triggleman/ai-usage-monitor/releases/latest)**.
2. Download **AI-Usage-Monitor-x.y.z-Setup.exe** (recommended) or the **Portable** EXE if you don't want to install anything.
3. Run it. Windows SmartScreen may say "Windows protected your PC" because the app isn't code-signed yet: click **More info → Run anyway**.

The installed version updates itself automatically when a new release comes out. The portable version doesn't, so download new releases yourself.

## Set up (one minute)

1. Click **Sign in** on the Claude card and sign in to your Claude account in the window that opens.
2. Do the same on the ChatGPT card.
3. Done. Each sign-in window closes itself once your usage appears, and the meters refresh every 2 minutes.

You can also sign in or out under **Settings (⚙) → Accounts**, or from the tray icon.

**Tip:** if signing in with Google is blocked inside the app, use your email address (Claude emails you a code) or another sign-in option instead.

## Features

- Claude session and weekly limits; ChatGPT 5-hour and weekly limits, with reset countdowns
- Four views: full dashboard, compact, micro bar, or a strip that sits on the taskbar (cycle with ▣)
- Notifications at 75%, 90% and 100% used
- Seven-day usage history
- Today's Claude Code token totals (if you use Claude Code on this PC)
- Starts with Windows (turn it off in Settings or the tray menu)
- Manual entry (✎) for any meter the app can't read

## Privacy

- You sign in on the real claude.ai and chatgpt.com sites, inside the app. Passwords go straight to those sites, never to the app.
- Your sign-in is stored only on your PC, in the app's own browser storage. Sign out any time from Settings → Accounts.
- The app reads only the usage percentages and reset times from the usage pages. It doesn't read your chats, and it doesn't send anything anywhere: there's no server and no analytics.

## Optional browser extension

Built-in sign-in replaces the old Chrome/Edge companion extension. It still works if you prefer it: download **AI-Usage-Monitor-Extension.zip** from the release, unzip it, and load the folder via `chrome://extensions` → Developer mode → **Load unpacked**. Paste the pairing key from **Settings → Browser extension**, then keep the usage pages open in your browser.

## Develop

```
npm install
npm start     # run the app
npm test      # parser tests
```

- Every push builds test EXEs in GitHub Actions (see the run's artifacts).
- To publish a release, bump `version` in `package.json`, then push a tag: `git tag v1.6.0 && git push origin v1.6.0`. The workflow builds the installer, portable EXE and extension zip and publishes them as a GitHub Release. Installed copies pick it up automatically.
- Never commit `node_modules/` or `dist/`. They're in `.gitignore`, and Electron's binary is larger than GitHub's 100 MB file limit.

## License

MIT
