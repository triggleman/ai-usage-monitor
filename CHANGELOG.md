# Changelog

## 2.0.4
- Updates and links now point at the renamed repository, github.com/triggleman/headroom.

## 2.0.3
- The taskbar strip now shows small coloured "Claude" and "GPT" names by default. Prefer letters? Settings → Display → Taskbar marks. A custom image still overrides either.

## 2.0.2
- Resize the taskbar strip (60–160%) and the card (80–140%): sliders in Settings → Display, mouse wheel over the strip, or Ctrl + wheel over the card.
- Right-click the strip for Bigger, Smaller, Change icons and Settings.

## 2.0.1
- Choose which screen Headroom lives on (Settings → Display → Screen), for both the corner card and the taskbar strip.
- Use your own icons for Claude and ChatGPT: Settings → Display → Icons → Choose image (PNG, JPG or ICO). White backgrounds are removed automatically, and dark icons show light on a dark taskbar.

## 2.0.0 — Headroom
A rewrite from scratch, replacing AI Usage Monitor.

- Plan limits come straight from the usage endpoints that Claude Code and Codex use, with the sign-in they already keep on your PC: no extension, no page scraping, nothing to set up.
- No Claude Code or Codex? Connect with Chrome or Edge on a separate profile; Google sign-in works.
- Claude Code tokens today, with 7- and 30-day cost at current API prices.
- Month-to-date API spend for Anthropic and OpenAI (admin keys, encrypted on your PC).
- New clean design: a card for a screen corner, or a slim strip in the taskbar's empty space (drag to position, click to open).
- Starts with Windows, notifies at 80% and 95%, updates itself from GitHub Releases.
