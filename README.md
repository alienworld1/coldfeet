# ColdFeet

Put a Solana trade intention on ice for 5 minutes, 15 minutes, 1 hour or 24 hours. Thaw the ticket, review prices for the pool you chose and record your final decision. Reopen or delete tickets in My Record. ColdFeet uses a browser guest session and read-only market data. Iceboxes share one cooldown on the web or in Telegram while each participant keeps a private ticket.

## Run locally

Requires Node.js 24, pnpm, PostgreSQL, and a [CoinGecko Pro API key](https://www.coingecko.com/en/api).

```sh
pnpm install --frozen-lockfile
cp .env.example .env
pnpm db:migrate
pnpm dev
```

Fill in `.env` before running the migration. Set `DATABASE_MIGRATION_URL` to your migration connection and `DATABASE_URL` to an isolated app connection. Generate separate 32-byte hex secrets for `WORKER_SECRET` and `RATE_LIMIT_HASH_SECRET` with `openssl rand -hex 32`.

CoinGecko indexes Solana mainnet pools. ColdFeet validates mints with Solana Kit and keeps the selected mint, pool and price side fixed for the start and expiry observations and the Rollercoaster chart. Optional wallet checks use CoinGecko’s indexed Solana trades and finalized Solana RPC data. Wallet evidence is private and scoped to the supplied address and that ticket’s actual wait. The worker corroborates supported Jupiter routes and marks swaps with uncertain attribution as inconclusive.

## Deploy the worker

1. Run `pnpm db:migrate` through a Supabase direct or session-pooler connection. During an upgrade from the five-minute version, make the new worker active before resuming dispatch. Create the `coldfeet_app` login with a unique password, then apply [ops/runtime-role.sql](ops/runtime-role.sql) as the migration owner. Set Vercel's `DATABASE_URL` to this login's transaction-pooler URL with TLS. Keep the `coldfeet` schema private.
2. Set the deployment's `APP_ORIGIN` to its HTTPS origin. Set the CoinGecko key and both generated secrets on the server. If Vercel picks a different pnpm version, enable Corepack for the project so it honors `packageManager`.
3. In Supabase Vault, save the deployment's full `/api/internal/worker` URL as `coldfeet_worker_url` and the matching bearer secret as `coldfeet_worker_secret`. Apply [ops/supabase-cron.sql](ops/supabase-cron.sql) as the migration owner. For a Vercel-protected pilot, also save its automation bypass in Vault as `coldfeet_vercel_automation_bypass`. Cron sends it as a header. The URL must accept authenticated worker requests from Supabase without a browser login. Reapply the runtime grants and Cron SQL after the Icebox migration. Inspect the `coldfeet-expiry` Cron history and worker logs after freezing a ticket.

## Connect Telegram

Create a dedicated bot with [BotFather](https://t.me/BotFather) and keep group privacy enabled. Set its token and username on the deployed app, plus a separate `TELEGRAM_WEBHOOK_SECRET` from `openssl rand -hex 32`. Point `APP_ORIGIN` at HTTPS. Telegram must be able to POST to `/api/telegram/webhook` without Vercel Authentication.

Run `pnpm exec node --env-file=.env ops/telegram-webhook.mjs --register` with the deployment’s settings to register the webhook and commands. Omit `--register` to inspect the registration. Add the bot to a test group and try `/cool <mint> 5m`. In a DM, use `/cool <mint>` for a personal ticket or `/record` for private web access.

## Enable sharing

Receipt export and public records use `COINGECKO_SHARING_ENABLED=true` after confirming CoinGecko's display, export and retention rights. Set `BLIND_THAW_PILOT_TICKETS` to the ordered, comma-separated participation IDs of a predefined pilot cohort. Blind Thaw includes each completed ticket whose owner publishes it and opts in. Reapply the runtime grants after migrating.

## Verify

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Set `TEST_DATABASE_URL` to a disposable local database whose name ends in `_test` to exercise real transactions and lease recovery. The integration tests migrate it and clear test rows. For the five-minute Playwright check, install Chromium with `pnpm exec playwright install chromium`, then set `LIVE_TEST_ORIGIN` and `LIVE_TEST_WORKER_SECRET` for an isolated app using live CoinGecko. Run `pnpm test:e2e`. Set `LIVE_TEST_CRON=1` to leave expiry dispatch to Supabase during that check. For the personal ticket tests, point `LOCAL_E2E_ORIGIN` at an isolated localhost app backed by the disposable database in `LOCAL_E2E_DATABASE_URL` (database name ending in `_e2e`).
