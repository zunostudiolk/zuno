# Zuno: Play & Chat

A guest-first social and gaming community prototype, now with a Windows desktop app configuration.

## Windows desktop app
See WINDOWS.md for setup and installer instructions. Install Node.js LTS, then run npm install and npm run dev. Build a Windows x64 installer with npm run dist:win; output goes to release/.

## Current prototype
- No mandatory login; starts as Guest.
- Responsive Zuno interface with local channels and local chat messages.
- Searchable directory of the 100 distinct feature concepts represented in the supplied 2,000-entry feature document.
- Windows Electron desktop shell, native app identity and rounded-square icon configuration.
- Installer configuration for Start Menu and desktop shortcuts.

## Important
This is an early front-end prototype. Messages are stored only on the current device and do not sync with other users. Voice/video, live presence, moderation enforcement, push delivery, shared file storage and multiplayer require a trusted backend and further implementation. Do not use this prototype for private conversations.