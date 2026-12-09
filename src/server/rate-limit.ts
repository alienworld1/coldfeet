import "server-only";
import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { rateLimitSecret } from "./config";
import { db } from "./db";
import { RequestError } from "./errors";
import { rateBuckets } from "./schema";

export function sourceKey(request: Request) {
  const address =
    process.env.VERCEL === "1"
      ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
      : undefined;
  return createHmac("sha256", rateLimitSecret())
    .update(`ip:${address ?? "local"}`)
    .digest("hex");
}

export async function takeRate(scope: string, key: string, limit: number) {
  const minute = sql<number>`floor(extract(epoch from statement_timestamp()) / 60)::integer`;
  const [taken] = await db()
    .insert(rateBuckets)
    .values({ scope, key, minute, count: 1 })
    .onConflictDoUpdate({
      target: [rateBuckets.scope, rateBuckets.key, rateBuckets.minute],
      set: { count: sql`${rateBuckets.count} + 1` },
      setWhere: sql`${rateBuckets.count} < ${limit}`,
    })
    .returning({ count: rateBuckets.count });
  return Boolean(taken);
}

export async function requireRate(scope: string, key: string, limit: number) {
  if (!(await takeRate(scope, key, limit))) {
    throw new RequestError(
      429,
      "RATE_LIMITED",
      "Too many requests. Try again in a minute.",
    );
  }
}
