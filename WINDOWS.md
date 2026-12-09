# Zuno for Windows

Zuno is being packaged as a Windows desktop application using Electron. It opens the existing Zuno interface in a native desktop window, with a Windows app identity and rounded-square Zuno icon for the window/taskbar, Start Menu shortcut, desktop shortcut and installer.

## Requirements
- Windows 10 or Windows 11, 64-bit
- Node.js LTS (includes npm)
- Git (optional)

## Run the desktop app
1. Install Node.js LTS from https://nodejs.org/.
2. Download or clone this repository.
3. Open PowerShell in the project folder.
4. Run:

   npm install
   npm run dev

## Build the Windows installer
Run:

   npm install
   npm run dist:win

The NSIS installer is generated in the release folder. It creates Start Menu and desktop shortcuts. The packaged app is currently x64.

## Current Windows build scope
This is the first desktop shell around the existing guest-first Zuno prototype. It includes the native Windows window, app identity, rounded-square app icon, installer configuration, local guest profile, local-only channels and local-only chat messages.

It is not yet a live multi-user chat service. Messages are stored in the current Windows user's browser storage and are not delivered to other users. Voice/video, synchronized friends and communities, push notifications, multiplayer services and server moderation need a backend and further implementation. Treat this as an early prototype, not a secure private messenger.