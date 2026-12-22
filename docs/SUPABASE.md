# Tokizora (`時空`) — Supabase (cloud sync & accounts)

Tokizora stays local-first: every app works with no account and no network.
Supabase adds optional accounts and sync between web, desktop, iPhone and
Android. How sync works is in [`SYNC.md`, section 11](./SYNC.md).

## Project

| | |
| :-- | :-- |
| Project | "Tokizora", ref `slcmgxjqikichsekvylu`, region eu-west-1, Postgres 17 |
| API URL | `https://slcmgxjqikichsekvylu.supabase.co` |
| Publishable key | `sb_publishable_al8SFvFGrDlXvH-Dt_krIg_F7tC3mLa` (public, safe in app bundles) |
| JWKS (verify user JWTs on a server) | `https://slcmgxjqikichsekvylu.supabase.co/auth/v1/.well-known/jwks.json` |
| Dashboard | <https://supabase.com/dashboard/project/slcmgxjqikichsekvylu> |

Never commit the secret key or the database password. Row Level Security on
every table decides what a signed-in user can read; the publishable key alone
reads nothing private.

## Web and Mac

- Client and server calls: [`apps/web/src/cloud/supabase.ts`](../apps/web/src/cloud/supabase.ts).
  The URL and publishable key are built in. To use another project, copy
  [`apps/web/.env.example`](../apps/web/.env.example) to `apps/web/.env.local`
  (git-ignored) and change the two values.
- Signing in: [`account.ts`](../apps/web/src/cloud/account.ts). The Mac app opens
  the browser for Google and gets the answer back as a
  `com.hoshizora.tokizora.app://auth-callback` link (`sign_in.rs`, `Info.plist`);
  that only works in the built app, not under `npm run dev:desktop`. Passkeys work
  only on `tokizora.hoshizora.app`.
- Run: `npm run dev:web` from the repo root.

## Schema and migrations

- `supabase/migrations/` holds the schema, applied to the hosted project on
  2026-12-22. Older notes call the three sync migrations `0001`
  (`initial_schema`), `0002` (`sync_email_social`) and `0003`
  (`recurrence_tz_and_engine_prefs`). `calendars` and `calendar_items` use `text` ids with primary key
  `(id, user_id)` (ids are unique per owner; every user has a `"local"`
  calendar), so every calendar lookup also matches its owner.
- New migration: `npx supabase migration new <name>`.
- This repo applies migrations to the hosted project through the Supabase MCP
  connector (cloud sessions have no CLI login). The connector stamps its own
  version, so rename the file to the version `list_migrations` reports; that
  keeps `npx supabase db push` consistent for anyone using the CLI.
- With the CLI: `npx supabase login`, `npx supabase link --project-ref
  slcmgxjqikichsekvylu`, then `npx supabase db push --dry-run` and
  `npx supabase db push --yes --remote`.

## Auth

Configured in [`supabase/config.jsonc`](../supabase/config.jsonc)
(`npx supabase config push --yes`, or the same values in the dashboard):

- Email & password (8+ characters, letters and digits, email confirmation on).
  Supabase's built-in mailer sends 2 emails an hour, and only to members of the
  Supabase organization; add custom SMTP before anyone else signs up by email.
- Passkeys (experimental in Supabase Auth; the client opts in). Relying party
  `tokizora.hoshizora.app`. Changing it later invalidates every passkey.
- Sign in with Apple is on for the iPhone app (native, bundle id
  `com.hoshizora.tokizora.app`). Web and Android also need a Services ID and a
  secret made from an Apple key, renewed every 6 months.
- Sign in with Google is on. Its secret is only in the dashboard (locally
  `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`). The iPhone app must offer Apple
  whenever it offers Google.
- Redirects: `https://tokizora.hoshizora.app/app/`, Pages previews,
  `http://localhost:8081` (Expo web dev) and
  `com.hoshizora.tokizora.app://auth-callback` (phone apps).

## Privacy

The web app hides sync until the `account_sync` migration is on the hosted
project (`apps/web/src/cloud/offered.ts`). The commit that shows it also brings
back the sync wording of `apps/web/public/{privacy,welcome}.html` from commit
`e8b6d05`. No phone beta before that either: the phone apps do show sync. Play and App Store data-safety
answers have to say the same before a build with sync leaves the beta.
