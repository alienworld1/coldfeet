import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { z } from "zod";
import { origin, telegramConfig } from "./config";
import { db, type Transaction } from "./db";
import { RequestError } from "./errors";
import {
  insertSession,
  hashCredential,
  readSession,
  saveCookie,
} from "./session";
import {
  actors,
  freezeRequests,
  iceboxDepartures,
  iceboxes,
  linkChallenges,
  participations,
  sessions,
  telegramIdentities,
} from "./schema";

export const credential = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const newSecret = () => randomBytes(32).toString("base64url");
const invalidLink = () =>
  new RequestError(
    409,
    "LINK_INVALID",
    "This link is no longer available. Start again.",
  );
type Browser = NonNullable<Awaited<ReturnType<typeof readSession>>>;
type Challenge = typeof linkChallenges.$inferSelect;

export function botLink(payload: string) {
  const config = telegramConfig();
  if (!config)
    throw new RequestError(503, "BOT_UNAVAILABLE", "Telegram is unavailable.");
  return `https://t.me/${config.name}?start=${payload}`;
}

async function lockTelegram(tx: Transaction, telegramUserId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`telegram:${telegramUserId}`}, 0))`,
  );
}

async function findIdentity(
  tx: Transaction | ReturnType<typeof db>,
  telegramUserId: string,
) {
  const [identity] = await tx
    .select()
    .from(telegramIdentities)
    .where(eq(telegramIdentities.telegramUserId, telegramUserId));
  return identity;
}

async function provisionIdentity(tx: Transaction, telegramUserId: string) {
  const [actor] = await tx
    .insert(actors)
    .values({})
    .returning({ id: actors.id });
  await tx
    .insert(telegramIdentities)
    .values({ telegramUserId, actorId: actor.id });
  return actor.id;
}

async function telegramActorInTransaction(
  tx: Transaction,
  telegramUserId: string,
) {
  await lockTelegram(tx, telegramUserId);
  return (
    (await findIdentity(tx, telegramUserId))?.actorId ??
    provisionIdentity(tx, telegramUserId)
  );
}

export function telegramActor(telegramUserId: string) {
  return db().transaction((tx) =>
    telegramActorInTransaction(tx, telegramUserId),
  );
}

export async function issueAccess(telegramUserId: string, destination: string) {
  const secret = newSecret();
  await db().transaction(async (tx) => {
    const actorId = await telegramActorInTransaction(tx, telegramUserId);
    await tx.insert(linkChallenges).values({
      secretHash: hashCredential(secret),
      purpose: "access",
      actorId,
      telegramUserId,
      destination,
      expiresAt: sql`clock_timestamp() + interval '5 minutes'`,
    });
  });
  return `${origin()}/telegram/access#${secret}`;
}

export async function issueConnect(browser: Browser) {
  const secret = newSecret();
  const url = botLink(`link_${secret}`);
  await db()
    .insert(linkChallenges)
    .values({
      secretHash: hashCredential(secret),
      purpose: "connect",
      actorId: browser.actorId,
      sessionHash: browser.tokenHash,
      expiresAt: sql`clock_timestamp() + interval '10 minutes'`,
    });
  return { url, secret };
}

function available() {
  return and(
    isNull(linkChallenges.consumedAt),
    gt(linkChallenges.expiresAt, sql`clock_timestamp()`),
  );
}

export async function presentConnect(
  secretHash: string,
  telegramUserId: string,
) {
  const [challenge] = await db()
    .update(linkChallenges)
    .set({ telegramUserId })
    .where(
      and(
        eq(linkChallenges.secretHash, secretHash),
        eq(linkChallenges.purpose, "connect"),
        available(),
        or(
          isNull(linkChallenges.telegramUserId),
          eq(linkChallenges.telegramUserId, telegramUserId),
        ),
      ),
    )
    .returning({ id: linkChallenges.id });
  return challenge?.id ?? null;
}

export async function confirmConnect(id: string, telegramUserId: string) {
  const [challenge] = await db()
    .update(linkChallenges)
    .set({
      confirmedAt: sql`coalesce(${linkChallenges.confirmedAt}, clock_timestamp())`,
    })
    .where(
      and(
        eq(linkChallenges.id, id),
        eq(linkChallenges.purpose, "connect"),
        eq(linkChallenges.telegramUserId, telegramUserId),
        available(),
      ),
    )
    .returning({ id: linkChallenges.id });
  return Boolean(challenge);
}

async function mergeActors(tx: Transaction, guest: string, target: string) {
  const [existing] = await tx
    .select({ id: telegramIdentities.telegramUserId })
    .from(telegramIdentities)
    .where(eq(telegramIdentities.actorId, guest));
  if (existing)
    throw new RequestError(
      409,
      "ALREADY_LINKED",
      "This browser is linked to a different Telegram account. Switch accounts or use a separate browser.",
    );
  const [conflict] = await tx.execute<{ clash: boolean }>(sql`
    select exists(
      select 1 from coldfeet.participations a
      join coldfeet.participations b using (cooldown_id)
      join coldfeet.iceboxes i using (cooldown_id)
      where a.actor_id = ${guest} and b.actor_id = ${target}
    ) as clash
  `);
  if (conflict.clash)
    throw new RequestError(
      409,
      "ICEBOX_CONFLICT",
      "Both records have a ticket in the same Icebox. Delete one deliberately or use a separate browser session.",
    );

  // An idempotency key belongs to its original operation. Reject the unlikely
  // collision rather than dropping either mapping or changing the commitments.
  const [keyConflict] = await tx.execute<{ clash: boolean }>(sql`
    select exists(
      select 1 from coldfeet.freeze_requests a join coldfeet.freeze_requests b using (key)
        where a.actor_id = ${guest} and b.actor_id = ${target}
      union all
      select 1 from coldfeet.iceboxes a join coldfeet.iceboxes b using (creation_key)
        where a.creator_id = ${guest} and b.creator_id = ${target}
    ) as clash
  `);
  if (keyConflict.clash)
    throw new RequestError(
      409,
      "LINK_CONFLICT",
      "These records could not be linked. Use a separate browser session.",
    );
  await tx
    .update(freezeRequests)
    .set({ actorId: target })
    .where(eq(freezeRequests.actorId, guest));
  await tx
    .update(participations)
    .set({ actorId: target })
    .where(eq(participations.actorId, guest));
  // A deleted duplicate no longer blocks a merge. Keep one membership
  // marker per actor and preserve every remaining private ticket.
  await tx.execute(sql`
    delete from coldfeet.icebox_departures d where d.actor_id in (${guest}, ${target}) and (
      exists (select 1 from coldfeet.participations p where p.cooldown_id = d.cooldown_id and p.actor_id = ${target})
      or (d.actor_id = ${guest} and exists (
        select 1 from coldfeet.icebox_departures t where t.cooldown_id = d.cooldown_id and t.actor_id = ${target}
      ))
    )
  `);
  await tx
    .update(iceboxDepartures)
    .set({ actorId: target })
    .where(eq(iceboxDepartures.actorId, guest));
  await tx
    .update(iceboxes)
    .set({ creatorId: target })
    .where(eq(iceboxes.creatorId, guest));
  await tx.delete(sessions).where(inArray(sessions.actorId, [guest, target]));
  await tx.delete(actors).where(eq(actors.id, guest));
}

function matchedChallenge(
  secret: string,
  purpose: Challenge["purpose"],
  browser: Browser | null,
) {
  return and(
    eq(linkChallenges.secretHash, hashCredential(secret)),
    eq(linkChallenges.purpose, purpose),
    purpose === "connect" && browser
      ? and(
          eq(linkChallenges.actorId, browser.actorId),
          eq(linkChallenges.sessionHash, browser.tokenHash),
        )
      : undefined,
    available(),
  );
}

export async function finalizeLink(
  purpose: Challenge["purpose"],
  secret: string,
  browser: Browser | null,
  choice: "link" | "switch" | "open",
) {
  if (purpose === "connect" && (!browser || choice !== "link"))
    throw invalidLink();
  const predicate = matchedChallenge(secret, purpose, browser);
  const newToken = newSecret();
  const destination = await db().transaction(async (tx) => {
    const [candidate] = await tx.select().from(linkChallenges).where(predicate);
    if (!candidate) throw invalidLink();
    if (
      !candidate.telegramUserId ||
      (purpose === "connect" && !candidate.confirmedAt)
    )
      throw new RequestError(
        409,
        "BOT_CONFIRMATION_REQUIRED",
        "Confirm the link in Telegram first.",
      );
    const telegramUserId = candidate.telegramUserId;
    await lockTelegram(tx, telegramUserId);
    const identity = await findIdentity(tx, telegramUserId);
    const lockIds = [
      ...new Set(
        [candidate.actorId, browser?.actorId, identity?.actorId].filter(
          (id) => id !== undefined,
        ),
      ),
    ].sort();
    const principals = await tx
      .select({ id: actors.id })
      .from(actors)
      .where(inArray(actors.id, lockIds))
      .orderBy(actors.id)
      .for("update");
    if (principals.length !== lockIds.length) throw invalidLink();
    if (browser) {
      const [session] = await tx
        .select({ actorId: sessions.actorId })
        .from(sessions)
        .where(
          and(
            eq(sessions.tokenHash, browser.tokenHash),
            eq(sessions.actorId, browser.actorId),
            gt(sessions.expiresAt, sql`clock_timestamp()`),
          ),
        )
        .for("update");
      if (!session) throw invalidLink();
    }
    const [challenge] = await tx
      .update(linkChallenges)
      .set({ consumedAt: sql`clock_timestamp()` })
      .where(predicate)
      .returning();
    if (!challenge) throw invalidLink();

    let target = identity?.actorId;
    if (purpose === "connect" && !target) {
      const [linked] = await tx
        .select()
        .from(telegramIdentities)
        .where(eq(telegramIdentities.actorId, challenge.actorId));
      if (linked)
        throw new RequestError(
          409,
          "ALREADY_LINKED",
          "This browser already has a linked Telegram account.",
        );
      target = challenge.actorId;
      await tx
        .insert(telegramIdentities)
        .values({ telegramUserId, actorId: target });
      await tx.delete(sessions).where(eq(sessions.actorId, target));
    }
    if (!target || (purpose === "access" && target !== challenge.actorId))
      throw invalidLink();
    if (browser && browser.actorId !== target) {
      if (choice === "open")
        throw new RequestError(
          409,
          "CHOOSE_ACCOUNT",
          "Choose whether to link or switch records.",
        );
      if (choice === "link") await mergeActors(tx, browser.actorId, target);
    }
    if (browser)
      await tx
        .delete(sessions)
        .where(eq(sessions.tokenHash, browser.tokenHash));
    await tx
      .update(actors)
      .set({ lastActiveAt: sql`clock_timestamp()` })
      .where(eq(actors.id, target));
    await insertSession(tx, target, newToken);
    return challenge.destination ?? "/record";
  });
  const store = browser?.cookieStore ?? (await cookies());
  saveCookie(store, newToken);
  return { destination };
}

export async function accessOptions(secret: string, browser: Browser | null) {
  const [challenge] = await db()
    .select({ actorId: linkChallenges.actorId })
    .from(linkChallenges)
    .where(matchedChallenge(secret, "access", browser));
  if (!challenge) throw invalidLink();
  const unrelated = browser !== null && browser.actorId !== challenge.actorId;
  if (!unrelated) return { unrelated, canLink: false };
  const [linked] = await db()
    .select({ actorId: telegramIdentities.actorId })
    .from(telegramIdentities)
    .where(eq(telegramIdentities.actorId, browser.actorId));
  return { unrelated, canLink: !linked };
}
