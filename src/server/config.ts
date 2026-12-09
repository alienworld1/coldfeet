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

export function workerSecret() {
  return secret.parse(process.env.WORKER_SECRET);
}

export function rateLimitSecret() {
  return secret.parse(process.env.RATE_LIMIT_HASH_SECRET);
}
