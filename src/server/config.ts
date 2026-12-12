import "server-only";
import { z } from "zod";

const appOrigin = z.url().refine((value) => {
  const url = new URL(value);
  return (
    url.origin === value &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)))
  );
});

const secret = z.string().regex(/^[a-fA-F0-9]{64}$/);
const postgresUrl = z.string().regex(/^postgres(?:ql)?:\/\//);

export function origin() {
  return appOrigin.parse(process.env.APP_ORIGIN);
}

export function databaseUrl() {
  return postgresUrl.parse(process.env.DATABASE_URL);
}

export function marketKey() {
  return z
    .string()
    .trim()
    .min(10)
    .parse(process.env.COINGECKO_API_KEY || process.env.COINGECKO_PRO_API_KEY);
}

export function sharingEnabled() {
  return process.env.COINGECKO_SHARING_ENABLED === "true";
}

const pilotOrder = z.array(z.uuid()).max(100);

export function blindPilotOrder() {
  const order = process.env.BLIND_THAW_PILOT_TICKETS?.trim();
  return order ? pilotOrder.parse(order.split(",").map((id) => id.trim())) : [];
}

export function workerSecret() {
  return secret.parse(process.env.WORKER_SECRET);
}

export function rateLimitSecret() {
  return secret.parse(process.env.RATE_LIMIT_HASH_SECRET);
}

const telegramUsername = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{1,28}bot$/i);

export const defaultTelegramBotUsername = "coldfeet_slush_bot";

export function telegramBotUsername() {
  const parsed = telegramUsername.safeParse(process.env.TELEGRAM_BOT_USERNAME);
  return parsed.success ? parsed.data : defaultTelegramBotUsername;
}

const telegramSettings = z.object({
  token: z.string().regex(/^\d{5,16}:[A-Za-z0-9_-]{25,70}$/),
  name: telegramUsername,
  webhookSecret: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
});

export function telegramConfig() {
  const settings = telegramSettings.safeParse({
    token: process.env.TELEGRAM_BOT_TOKEN,
    name: process.env.TELEGRAM_BOT_USERNAME,
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET,
  });
  return settings.success ? settings.data : null;
}
