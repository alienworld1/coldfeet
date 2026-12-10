# ColdFeet

Give it a minute.

ColdFeet puts a Solana buy or sell urge on a short timer. Record what you were about to do, why, and how long you want to wait (5m, 15m, 1h, or 24h), then step away. When the cooldown expires, revisit your original note, check what the tracked pool actually did, optionally inspect a public wallet for early swaps, and export a shareable receipt.

[Open ColdFeet](https://coldfeet.vercel.app/)

## What it does

- **Personal cooldowns**: Search any Solana token by name, ticker, or mint, pick a reason, and freeze a ticket with a one-second hold (or keyboard activation). No account or wallet connection required.
- **Blind Thaw**: Land on a real past Solana window with the outcome hidden, decide whether to wait or act, and flip it open to see what happened.
- **Did You Cave?**: Paste any public Solana address to check for early swaps within your exact wait window alongside your own self-report.
- **Iceboxes**: Share a single cooldown window on the web or in a Telegram group (`/cool <mint> 15m`) while keeping individual notes, amounts, wallet checks, and final choices private.
- **Receipts and Confessions**: Export a 4:5 PNG ticket summary (or a Confession receipt after an early trade) with sensitive fields hidden by default.

## CoinGecko and Solana

ColdFeet runs read-only on Solana mainnet using CoinGecko Pro onchain data and finalized Solana RPC corroboration:

| Endpoint                                             | Product use                                                       |
| ---------------------------------------------------- | ----------------------------------------------------------------- |
| `/onchain/search/pools`                              | Token lookup by name, ticker, or mint with pool liquidity context |
| `/onchain/networks/solana/pools/multi/{addresses}`   | Start, expiry, and on-demand price snapshots on the pinned pool   |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute` | Bounded Rollercoaster charts and Blind Thaw replays               |
| `/onchain/networks/solana/wallets/{address}/trades`  | Time- and token-scoped early-swap checks for monitored addresses  |

- **Address and pool pinning**: Solana mints and monitored addresses are validated with `@solana/kit` in exact base58 form. Each ticket pins one mint, pool, and price side for its full window without silent substitution.
- **Swap corroboration**: Candidate wallet trades are verified against finalized Solana mainnet RPC transaction data to distinguish acquisitions, disposals, and native SOL/WSOL legs from routing hops or transfers. Ambiguous results stay inconclusive.
- **Rate discipline and attribution**: Interactive lookups and scheduled expiry workers use separate rate-limit lanes (60 requests/minute each, with bounded 12-request caps for charts and wallet scans) and share a global provider backoff on 429 responses. CoinGecko API attribution appears across web pages, Telegram cards, and exported PNG receipts.
- **No custody or execution**: ColdFeet never holds keys, requests signatures, or submits swaps; choosing to proceed links out cleanly to Jupiter.

## Run locally

Requires **Node.js 24**, **pnpm**, **PostgreSQL**, and a [CoinGecko Pro API key](https://www.coingecko.com/en/api) with access to the onchain wallet-trades endpoint.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
pnpm db:migrate
pnpm dev
```

Fill in `.env` before migrating:

- **Required**: `APP_ORIGIN`, `DATABASE_URL` (runtime connection), `DATABASE_MIGRATION_URL` (schema owner connection), `COINGECKO_API_KEY`, and two distinct 32-byte hex secrets (`WORKER_SECRET` and `RATE_LIMIT_HASH_SECRET`, generated with `openssl rand -hex 32`).
- **Optional Telegram bot**: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, and `TELEGRAM_WEBHOOK_SECRET`.
- **Optional public sharing**: `COINGECKO_SHARING_ENABLED=true` (when CoinGecko display/export rights apply) and `BLIND_THAW_PILOT_TICKETS` (ordered comma-separated participation IDs for curated Blind Thaw cohorts).

## Production setup

ColdFeet deploys cleanly to Vercel (Next.js App Router, Node runtime) backed by Supabase PostgreSQL and Supabase Cron:

1. **Migrate and isolate the runtime role**: Run `pnpm db:migrate` as the migration owner, create the `coldfeet_app` login with a unique password, and apply [ops/runtime-role.sql](ops/runtime-role.sql). Point `DATABASE_URL` at the `coldfeet_app` transaction-pooler URL with TLS; keep the `coldfeet` schema private.
2. **Schedule expiry and cleanup**: Store your deployed `/api/internal/worker` URL (`coldfeet_worker_url`) and matching bearer secret (`coldfeet_worker_secret`) in Supabase Vault, then apply [ops/supabase-cron.sql](ops/supabase-cron.sql). If Vercel deployment protection is enabled, also store `coldfeet_vercel_automation_bypass` in Vault so `coldfeet-expiry` and `coldfeet-cleanup` requests authenticate cleanly.
3. **Register Telegram (optional)**: Create a bot with [BotFather](https://t.me/BotFather) (group privacy enabled), ensure `/api/telegram/webhook` is publicly reachable over HTTPS, and run:

   ```sh
   pnpm exec node --env-file=.env ops/telegram-webhook.mjs --register
   ```

## Verify

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

- **PostgreSQL integration suite**: Set `TEST_DATABASE_URL` to a disposable database ending in `_test` to run transaction, lease-recovery, and Telegram update tests.
- **Playwright E2E suite**: Install Chromium (`pnpm exec playwright install chromium`) and run `pnpm test:e2e` against an isolated local app (`LOCAL_E2E_ORIGIN`, `LOCAL_E2E_WORKER_SECRET`, and a `_e2e` database via `LOCAL_E2E_DATABASE_URL`, plus `SHARING_E2E=1` for receipt and Blind Thaw coverage), or against a live environment via `LIVE_TEST_ORIGIN` and `LIVE_TEST_WORKER_SECRET`.
