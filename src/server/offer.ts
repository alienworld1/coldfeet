import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Asset } from "@/lib/tickets";
import { rateLimitSecret } from "./config";
import { RequestError } from "./errors";
import { address } from "./market-facts";

const offer = z.object({
  mint: address,
  pool: address,
  poolSide: z.enum(["base", "quote"]),
  name: z.string().trim().min(1).max(120),
  symbol: z.string().trim().min(1).max(32),
  venue: z.string().max(80).nullable(),
  poolCreatedAt: z.iso.datetime({ offset: true }).nullable(),
  expires: z.number().int().positive(),
});

function signature(body: string) {
  return createHmac("sha256", rateLimitSecret())
    .update(`pool-offer:${body}`)
    .digest();
}

export function issueOffer(asset: Asset) {
  const body = Buffer.from(
    JSON.stringify(
      offer.parse({ ...asset, expires: Date.now() + 30 * 60_000 }),
    ),
  ).toString("base64url");
  return `${body}.${signature(body).toString("base64url")}`;
}

export function verifyOffer(value: string): Asset {
  const [body, signed, extra] = value.split(".");
  const rejected = new RequestError(
    409,
    "RESELECT_POOL",
    "Search again and reselect your tracked pool.",
  );
  if (
    !body ||
    !signed ||
    extra !== undefined ||
    !/^[A-Za-z0-9_-]{43}$/.test(signed)
  )
    throw rejected;
  if (!timingSafeEqual(signature(body), Buffer.from(signed, "base64url")))
    throw rejected;
  const parsed = offer.safeParse(
    JSON.parse(Buffer.from(body, "base64url").toString("utf8")),
  );
  if (!parsed.success || Date.now() >= parsed.data.expires) throw rejected;
  return parsed.data;
}
