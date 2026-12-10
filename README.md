# ColdFeet

Put a Solana trade intention on ice for 5 minutes, 15 minutes, 1 hour or 24 hours. Thaw the ticket, review prices for the pool you chose and record your final decision. Reopen or delete tickets in My Record. ColdFeet uses a browser guest session and read-only market data. Iceboxes share one cooldown on the web or in Telegram while each participant keeps a private ticket. Blind Thaw lets first-time visitors test their gut on recent Solana market moments before creating a ticket, and resolved tickets export as standard or confession receipts.

[Open ColdFeet](https://coldfeet.vercel.app/)

## Run locally

Requires Node.js 24, pnpm, PostgreSQL, and a [CoinGecko Pro API key](https://www.coingecko.com/en/api).

```sh
pnpm install --frozen-lockfile
cp .env.example .env
pnpm db:migrate
pnpm dev
```

Fill in `.env` before running the migration. Set `DATABASE_MIGRATION_URL` to your migration connection and `DATABASE_URL` to an isolated app connection. Generate separate 32-byte hex secrets for `WORKER_SECRET` and `RATE_LIMIT_HASH_SECRET` with `openssl rand -hex 32`.

## CoinGecko and Solana

CoinGecko supplies Solana pool search (`/onchain/search/pools`), start and expiry pool prices (`/onchain/networks/solana/pools/multi/{addresses}`), the bounded Rollercoaster and Blind Thaw replay OHLCV series (`/onchain/networks/solana/pools/{pool}/ohlcv/minute`), and indexed wallet trades (`/onchain/networks/solana/wallets/{address}/trades`). The key needs access to the onchain wallet-trades endpoint. ColdFeet allows up to 60 interactive and 60 scheduled requests per minute. Scheduled charts and wallet scans each have a 12-request cap within that budget. If CoinGecko throttles the key, all instances pause upstream calls until the shared retry deadline.

ColdFeet validates Solana mints with Solana Kit and keeps the mint, pool and price side fixed. Wallet checks use finalized Solana mainnet RPC to corroborate supported Jupiter routes. Wallet evidence is private and scoped to the supplied address and the ticket’s actual wait. Swaps with uncertain attribution remain inconclusive.

## Deploy the worker

1. Run `pnpm db:migrate` through a Supabase direct or session-pooler connection. During an upgrade from the five-minute version, make the new worker active before resuming dispatch. Create the `coldfeet_app` login with a unique password, then apply [ops/runtime-role.sql](ops/runtime-role.sql) as the migration owner. Set Vercel's `DATABASE_URL` to this login's transaction-pooler URL with TLS. Keep the `coldfeet` schema private.
2. Set the deployment's `APP_ORIGIN` to its HTTPS origin. Set the CoinGecko key and both generated secrets on the server. If Vercel picks a different pnpm version, enable Corepack for the project so it honors `packageManager`.
3. In Supabase Vault, save the deployment's full `/api/internal/worker` URL as `coldfeet_worker_url` and the matching bearer secret as `coldfeet_worker_secret`. Apply [ops/supabase-cron.sql](ops/supabase-cron.sql) as the migration owner. For a Vercel-protected pilot, also save its automation bypass in Vault as `coldfeet_vercel_automation_bypass`. Cron sends it as a header. The URL must accept authenticated worker requests from Supabase without a browser login.
4. Close the browser on a five-minute Freeze. Check the `coldfeet-expiry` Cron history and Vercel's `expiry_job` log for timing, retries and final outcome. Check `coldfeet-cleanup` after its daily run. If Cron succeeds while tickets remain pending, check the worker HTTP response in Supabase's pg_net history.

## Connect Telegram

Create a dedicated bot with [BotFather](https://t.me/BotFather) and keep group privacy enabled. Set its token and username on the deployed app, plus a separate `TELEGRAM_WEBHOOK_SECRET` from `openssl rand -hex 32`. Point `APP_ORIGIN` at HTTPS. Telegram must be able to POST to `/api/telegram/webhook` without Vercel Authentication.

Run `pnpm exec node --env-file=.env ops/telegram-webhook.mjs --register` with the deployment’s settings to register the webhook and commands. Omit `--register` to inspect the registration. Add the bot to a test group and try `/cool <mint> 5m`. In a DM, use `/cool <mint>` for a personal ticket or `/record` for private web access.

## Enable sharing

Receipt export and public records use `COINGECKO_SHARING_ENABLED=true` after confirming CoinGecko's display, export and retention rights. Set `BLIND_THAW_PILOT_TICKETS` to the ordered, comma-separated participation IDs of a predefined pilot cohort. Blind Thaw includes each completed ticket whose owner publishes it and opts in. Reapply the runtime grants after migrating.

If the API key lapses, new tickets need a working key and outstanding checks can become unavailable. Disable sharing if the display or export rights lapse, and follow the applicable terms for stored data.

## Verify

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Set `TEST_DATABASE_URL` to a disposable local database whose name ends in `_test` to exercise real transactions, lease recovery and Telegram update handling. The integration tests migrate it and clear test rows.

Install Chromium with `pnpm exec playwright install chromium`, then run `pnpm test:e2e` with the appropriate settings:

- **Five-minute live market check** — Set `LIVE_TEST_ORIGIN` and `LIVE_TEST_WORKER_SECRET` for an isolated app using live CoinGecko. Set `LIVE_TEST_CRON=1` to leave expiry dispatch to Supabase.
- **Personal and Icebox checks** — Set `LOCAL_E2E_ORIGIN`, `LOCAL_E2E_WORKER_SECRET` and `LOCAL_E2E_DATABASE_URL` for an isolated app on `127.0.0.1` using a migrated database whose name ends in `_e2e`.
- **Sharing checks** — Use that same local setup, set `SHARING_E2E=1` for Playwright, and enable sharing on the test app with the ordered IDs from [the sharing fixture](tests/fixtures/sharing.ts). Keep the fixture IDs out of hosted environments.
