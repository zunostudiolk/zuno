# Zuno backend setup

The app uses anonymous Supabase Auth sessions (shown in the UI as Guest), Postgres with RLS, Realtime, private Storage, and WebRTC for media transport. Anonymous sign-in must be enabled in the dedicated Zuno Supabase project. No service-role key belongs in the desktop app.

## Dedicated Supabase project

A separate project is required. The currently connected Supabase account has an existing project named "Mellow AI App"; Zuno must not modify it. The quoted creation cost for a new project in the available Mellow AI organization is $0/month on the current free plan. The user must confirm the organization before creation.

## Database

Apply `supabase/migrations/202612090001_zuno_core.sql` to the new Zuno project. This schema enables RLS on all app tables, adds chat/community/friend/report/call metadata, and creates a private upload bucket. Review Supabase security advisors after applying.

## Client configuration

Use only the project URL and publishable key in the renderer. Never ship a service-role/secret key. Enable anonymous sign-ins in Supabase Auth. Guest identity is a Supabase anonymous user, so messages can synchronize across sessions while the UI still displays Guest. Users should be told that anonymous identities may be lost if local app data is cleared.

## Calls

WebRTC carries audio/video/screen media peer-to-peer where possible. Supabase Realtime Broadcast is used for offer/answer/ICE signalling, not media transport. Production connectivity needs STUN and a TURN relay service; TURN credentials must be short-lived and issued server-side. Camera, microphone and screen-capture permission prompts must be explicit. No call feature should imply a connection before media and signalling succeed.

## Delivery stages

1. Supabase project + anonymous auth + schema + RLS verification.
2. Realtime chat, communities, friends, private uploads, online presence.
3. WebRTC one-to-one calls, then group calls and screen sharing.
4. Blocking/reporting/moderation workflows, accessibility, test coverage.
5. Windows installer signing, update mechanism, release verification.

This is an initial backend schema, not a complete production security review. Moderation administration, abuse rate limits, call signalling authorization, retention/deletion workflows and end-to-end encryption require further implementation and testing before public launch.

## Enable Guest access (required)

The database migrations are already applied to the project, but anonymous authentication is a dashboard-level Auth provider setting and is not exposed by the connected project-management tools.

1. Open [Zuno Authentication Providers](https://supabase.com/dashboard/project/lmxogpgkeivobepnojql/auth/providers).
2. Find **Anonymous Sign-Ins** (under the Auth providers / sign-in options area).
3. Enable it and save.
4. Restart the Zuno Windows app.

Zuno then calls `supabase.auth.signInAnonymously()`. The UI labels this session **Guest**; there is no email/password registration screen. Anonymous accounts are device-session identities and can be lost if the app's local data is cleared or the user moves to another device. Add account linking/recovery before public launch.

## First connected feature slice

`cloud.js` is loaded by `index.html` and is included in the Electron package. It uses the public publishable key only. On startup it creates/resumes an anonymous session, relies on the database trigger to create the Guest profile, creates a private starter community and the default text channels, loads channel messages, and subscribes to new message inserts.

The initial connected chat supports the starter text channels and channels created in the local channel UI. It does not yet implement synchronized friend lists, DM/group conversation creation, file upload UI, voice/video calls, group calls, screen sharing, TURN credentials, or notifications. Those are separate development milestones; the database tables alone do not mean those features are already usable.
