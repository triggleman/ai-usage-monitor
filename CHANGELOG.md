## V1.6.1
- Sign in with your browser: sign-in now opens in your installed Chrome or Edge (a separate profile used only by this app), so "Continue with Google" works. Close the window after signing in; usage is then read in the background with that browser, invisibly.
- Settings > Accounts > "Sign in using" switches between your browser (default) and the app window.

## V1.6.0
- Built-in sign-in: sign in to Claude and ChatGPT inside the app; it reads your usage pages in the background every 2 minutes. The browser extension is now optional.
- Sign in / sign out from Settings > Accounts, the tray menu, or the Sign in button on a provider card.
- Starts with Windows (toggle in Settings or the tray).
- Installer with Start menu and desktop shortcuts; automatic updates from GitHub Releases.
- Tagged versions are published as GitHub Releases with the installer, portable EXE and extension zip.
- Project moved to the top of the repo.

## V1.5.3
- Taskbar strip now follows the Windows taskbar (system) theme, not the app theme, so text stays readable with a dark taskbar and light apps.
- Reset countdowns read spelled-out units ("Resets in 2 hr 39 min") correctly; they were losing the minutes.
- Only one copy can run; launching again shows the existing overlay instead of a broken second bridge.
- Windows notifications declare the app ID they need to appear.
- Claude Code log scan is async and skips files not modified today, so big log folders no longer freeze the overlay.
- Notifications and alerts use readable names ("Claude weekly: 93% used").
- Manual entry keeps the saved reset time, and a blank percent clears the entry instead of saving 0%.
- Rings say "left" or "used". Compact mode no longer has empty space at the bottom.
- Clear "port in use" message when an older copy is still running.
- Sharper 256 px app icon. Source reformatted for readability. GitHub Actions build fixed (it ran from the wrong folder). Added .gitignore so node_modules/dist are never pushed.

## V1.5.2
- Fix inherited two-column meter grid in taskbar mode.
- Increase default width and add persistent font, logo and bar controls.
- Preserve browser bridge and extension.

# V1.5
- Taskbar overlay, monitor and offset controls, theme matching, hover details and click to expand.

# Changelog

## 1.3.0
- Dashboard parsers, reset times, persistent key, verified pairing and manual browser sync.
- Includes startup hotfix.

## 1.4.0
Three display modes, local history, notifications and customization. Existing browser bridge and extension unchanged.

## 1.5.1
- Borderless taskbar, provider marks, miniature meters, three appearances, pixel offsets and width.
- Avoid redundant window bounds updates; explicitly allow capture.
