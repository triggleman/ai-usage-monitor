# AI Usage Monitor

Windows desktop overlay (with a taskbar mode) that shows your ChatGPT and Claude plan usage limits and reset countdowns, fed by a small Chrome/Edge companion extension. Made by ToadFx.

- **App source:** `AI-Usage-Monitor-V1.5.2-release-source/` (current version 1.5.3)
- **Windows builds:** every push runs the *Windows EXE build* workflow; download the installer or portable EXE from the run's artifacts.
- **Setup and usage:** see the README inside the source folder.

## Develop

```
cd AI-Usage-Monitor-V1.5.2-release-source
npm install
npm start      # run the overlay
npm test       # parser tests
```

Never commit `node_modules/` or `dist/` (they're in `.gitignore`); Electron's binary is larger than GitHub's 100 MB file limit.
