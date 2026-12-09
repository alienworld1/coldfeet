import { Api } from "grammy";

const {
  APP_ORIGIN,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_BOT_USERNAME,
  TELEGRAM_WEBHOOK_SECRET,
} = process.env;
const origin = APP_ORIGIN && new URL(APP_ORIGIN);
if (
  !origin ||
  origin.origin !== APP_ORIGIN ||
  origin.protocol !== "https:" ||
  !TELEGRAM_BOT_TOKEN ||
  !TELEGRAM_BOT_USERNAME ||
  !/^[A-Za-z0-9_-]{32,256}$/.test(TELEGRAM_WEBHOOK_SECRET ?? "")
) {
  console.error(
    "Set APP_ORIGIN to a public HTTPS origin and configure the Telegram bot credentials.",
  );
  process.exit(1);
}

const url = `${origin.origin}/api/telegram/webhook`;
const api = new Api(TELEGRAM_BOT_TOKEN, { timeoutSeconds: 10 });
try {
  const bot = await api.getMe();
  if (bot.username?.toLowerCase() !== TELEGRAM_BOT_USERNAME.toLowerCase()) {
    console.error("The bot token and username belong to different bots.");
    process.exit(1);
  }
  const current = await api.getWebhookInfo();
  if (process.argv.includes("--register")) {
    if (current.url && current.url !== url) {
      console.error(
        "This bot already has a different webhook. Use a dedicated pilot bot.",
      );
      process.exit(1);
    }
    await api.setWebhook(url, {
      secret_token: TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ["message", "callback_query"],
    });
    await api.setMyCommands([
      { command: "cool", description: "Start a cooldown" },
      { command: "record", description: "Open My Record in a private chat" },
    ]);
  }
  const verified = await api.getWebhookInfo();
  const registered =
    verified.url === url &&
    verified.allowed_updates?.length === 2 &&
    verified.allowed_updates.includes("message") &&
    verified.allowed_updates.includes("callback_query");
  console.log(
    registered
      ? "ColdFeet webhook registered."
      : "ColdFeet webhook is not registered.",
  );
  if (!registered) process.exitCode = 1;
} catch {
  console.error(
    "Couldn't verify the Telegram webhook. Check the bot settings and try again.",
  );
  process.exitCode = 1;
}
