# Headroom

**See how much room you have left on Claude and ChatGPT, without opening either.**

Headroom is a small Windows widget that sits in a corner of your screen or in the empty space on your taskbar. It shows:

- **Plan limits:** Claude session and weekly limits, ChatGPT 5-hour and weekly limits, with reset countdowns
- **Claude Code:** tokens used today, and what the last 7 and 30 days would cost at API prices
- **API spend:** month-to-date cost on your Anthropic and OpenAI API accounts

Made by ToadFx.

<img src="docs/card.png" alt="Headroom card" width="320"><br>
<img src="docs/taskbar.png" alt="Headroom on the taskbar" width="330">

## Download

1. Open **[Releases](https://github.com/triggleman/ai-usage-monitor/releases/latest)** and download **Headroom-x.y.z-Setup.exe** (or the Portable EXE).
2. Run it. Because the app isn't code-signed yet, Windows may say "Windows protected your PC": click **More info → Run anyway**.

The installed version updates itself. It starts with Windows; turn that off in Settings or the tray menu.

## Connecting your accounts

**If you use Claude Code or the Codex CLI, there's nothing to do.** Headroom reads the sign-in they already keep on your PC and asks Anthropic and OpenAI for your limits the same way those tools do.

**If you don't,** click **Connect with Chrome** (or Edge) on the card. A browser window opens with a separate profile that belongs to Headroom, so your normal browser isn't touched. Sign in any way you like, Google included, then close the window. Headroom then checks your usage in the background every few minutes.

**API spend** needs an *admin* key: Settings → API spend. Get one from the [Anthropic Console](https://console.anthropic.com/settings/admin-keys) or [OpenAI](https://platform.openai.com/settings/organization/admin-keys).

## Using it

- **Corner or taskbar:** Settings → Display, or right-click the tray icon.
- **On the taskbar:** click the strip to open the full card; drag it left or right to fit your taskbar's empty space.
- **In a corner:** drag the card by its title to put it anywhere.
- **Size:** scroll the mouse wheel over the strip, Ctrl + scroll over the card, or use the sliders in Settings → Display. Right-click the strip for more.
- **More than one monitor:** Settings → Display → Screen.
- **Icons:** Settings → Display → Icons lets you pick any image for Claude and ChatGPT, such as their logo files.
- Bars turn amber at 75% and red at 90%, and you get a notification at 80% and 95%.

## Privacy

- Headroom has no server and no analytics. It talks only to Anthropic, OpenAI, claude.ai and chatgpt.com, and only to read your usage.
- It reads Claude Code's and Codex's sign-ins but never changes them.
- Admin keys are encrypted with Windows' own data protection.
- Browser sign-ins stay in Headroom's own browser profile on your PC. Disconnect any time in Settings.

## Develop

```
npm install
npm start      # run it
npm test       # unit tests
```

Pushing a tag like `v2.0.0` builds the installer and publishes a GitHub Release; installed copies update from there.

Headroom reads usage endpoints that Claude Code, Codex and the two websites use. They aren't public APIs and can change, so each one lives in its own file under `src/main/sources/`.

## License

MIT
