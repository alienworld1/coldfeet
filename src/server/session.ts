import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { origin } from "./config";
import { db } from "./db";
import { RequestError } from "./errors";
import { requireRate, sourceKey } from "./rate-limit";
import { actors, sessions } from "./schema";

const ninetyDays = 90 * 24 * 60 * 60;
const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const secureCookie = () => origin().startsWith("https:");
const cookieName = () =>
  secureCookie() ? "__Host-coldfeet" : "coldfeet-local";

async function readSession() {
  const cookieStore = await cookies();
  if (cookieStore.size === 0) return null;
  const token = cookieStore.get(cookieName())?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [session] = await db()
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.tokenHash, hash(token)),
        gt(sessions.expiresAt, sql`clock_timestamp()`),
      ),
    );
  return session ? { ...session, token, cookieStore } : null;
}

export async function actorId() {
  return (await readSession())?.actorId ?? null;
}

function saveCookie(store: Awaited<ReturnType<typeof cookies>>, token: string) {
  store.set(cookieName(), token, {
    httpOnly: true,
    secure: secureCookie(),
    sameSite: "lax",
    path: "/",
    maxAge: ninetyDays,
  });
}

export async function refreshSession() {
  const existing = await readSession();
  if (!existing) return null;
  if (Date.now() - Date.parse(existing.lastUsedAt) >= 86_400_000) {
    const changed = await db().transaction(async (tx) => {
      const [refreshed] = await tx
        .update(sessions)
        .set({
          lastUsedAt: sql`clock_timestamp()`,
          expiresAt: sql`clock_timestamp() + interval '90 days'`,
        })
        .where(
          and(
            eq(sessions.tokenHash, existing.tokenHash),
            gt(sessions.expiresAt, sql`clock_timestamp()`),
            sql`${sessions.lastUsedAt} <= clock_timestamp() - interval '1 day'`,
          ),
        )
        .returning({ actorId: sessions.actorId });
      if (!refreshed) return false;
      await tx
        .update(actors)
        .set({ lastActiveAt: sql`clock_timestamp()` })
        .where(eq(actors.id, refreshed.actorId));
      return true;
    });
    if (changed) saveCookie(existing.cookieStore, existing.token);
  }
  return existing.actorId;
}

export async function ensureSession(request: Request) {
  if (await refreshSession()) return;
  await requireRate("guest_session", sourceKey(request), 10);
  const token = randomBytes(32).toString("base64url");
  await db().transaction(async (tx) => {
    const [actor] = await tx
      .insert(actors)
      .values({})
      .returning({ id: actors.id });
    await tx.insert(sessions).values({
      actorId: actor.id,
      tokenHash: hash(token),
      expiresAt: sql`clock_timestamp() + interval '90 days'`,
    });
  });
  saveCookie(await cookies(), token);
}

export async function requireActor() {
  const actor = await refreshSession();
  if (!actor)
    throw new RequestError(
      401,
      "NO_SESSION",
      "Start a guest session and try again.",
    );
  return actor;
}
