---
type: guide
tags: [han, en, pwa]
---

# Installation, appearance and offline access

Open [HAN Notes](https://bishoku.github.io/han-notes-app/) in your browser. If installation is available, use the install icon in the address bar or the browser's install app menu. On mobile, look for Add to Home Screen. The PWA can open in a standalone window.

## Language, theme and font size

Press `Cmd/Ctrl+,` to open Settings. In General, choose English or Turkish and a light or dark theme. Changing language leaves your notes in their original language. Try small, medium and large font sizes in the editor header. For long documents, hide the side panels and check word count and estimated reading time in the status bar.

## Before going offline

Finish the first launch online. Enable the required model and try a sample PDF to load any OCR resources you need. Disconnect and verify that a note opens. Remote LLMs, external images and server backups may be unavailable offline.

## PWA stuck on the startup screen

1. Make sure any edits in other windows are saved. Select **Reload** if an update is offered.
2. Try the retry action. For local folders, check that the folder has not moved and renew permission.
3. Close HAN windows, quit the browser completely and reopen the same profile. A regular tab may launch the installed app automatically.
4. Keep site data intact. Clearing it can remove IndexedDB notes and history. If the issue persists, record the error message, browser and storage type.

---

[[00 Start Here]]  ·  [[02 Workspaces and Storage]]  ·  [[15 Embedding Models and Indexing]]  ·  [[19 Version History and Recovery]]
