# Zuno: Play & Chat

A guest-first, installable PWA foundation for a social chat and gaming community.

## Run locally

Serve this directory with any static HTTP server (service workers do not run reliably from `file://`). For example:

```bash
python -m http.server 5173
```

Open http://localhost:5173. Use the browser's Install App option to add Zuno to the desktop/taskbar. The rounded-square icon is in `icons/zuno.svg` and is referenced by the web app manifest.

## Current prototype

- Guest session with no registration screen.
- Responsive desktop/mobile shell, navigation, channels and local chat composer.
- Local browser persistence for guest profile, channels and demo messages.
- Searchable directory of 100 distinct feature concepts extracted from the supplied 2,000-entry Discord feature document. The source repeats the same 100 feature names across 20 community scenarios.
- PWA manifest and offline app-shell service worker.

## Important implementation boundary

This first commit is a **front-end prototype**. Messages and channels are stored in the current browser only; they do not sync to other people or devices. Voice/video, real-time presence, moderation enforcement, push delivery, file storage, and multiplayer sessions require a trusted backend and native/browser permissions. Guest mode is currently an anonymous local session, not a server-authenticated identity. Do not treat the prototype as production-ready for private conversations.

## Next production milestones

1. Add a backend (for example Supabase) with anonymous guest identities, row-level security, realtime channels, storage and moderation audit logs.
2. Add server membership, role/permission evaluation, invitations, friend requests and synchronized DMs.
3. Add WebRTC voice/video/screen share with TURN infrastructure and consent controls.
4. Add game/activity presence, safe matchmaking, reporting, blocking and age-appropriate community controls.
5. Add automated tests, accessibility checks, rate limits, abuse prevention, backups and deployment configuration.

## Feature source

The provided document contains 2,000 numbered entries but only 100 distinct feature names repeated across 20 community contexts. Zuno adapts those distinct capabilities to a guest-first model; Discord-specific paid or account-bound features are not represented as guaranteed Zuno services.
