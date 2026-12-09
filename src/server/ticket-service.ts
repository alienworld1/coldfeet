import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  FIVE_MINUTES,
  reasons,
  sides,
  type MarketAttempt,
  type Reflection,
  type TicketView,
} from "@/lib/tickets";
import { MarketError, samplePools } from "./coingecko";
import { db, type Transaction } from "./db";
import { notFound, RequestError } from "./errors";
import { normalizePool, usableStart } from "./market-facts";
import { verifyOffer } from "./offer";
import { requireRate } from "./rate-limit";
import {
  cooldowns,
  decisions,
  freezeRequests,
  jobs,
  observations,
  participations,
  resolutions,
} from "./schema";

export const freezeInput = z
  .strictObject({
    key: z.uuid(),
    offer: z.string().min(44).max(3000),
    side: z.enum(sides),
    reason: z.string().max(60),
    note: z
      .string()
      .trim()
      .max(500)
      .refine((value) => !value.includes("\0"))
      .optional()
      .default(""),
  })
  .refine((input) =>
    reasons[input.side].some((reason) => reason === input.reason),
  );

async function priorFreeze(
  connection: ReturnType<typeof db> | Transaction,
  actor: string,
  key: string,
  hash: string,
) {
  const [prior] = await connection
    .select({
      id: freezeRequests.participationId,
      hash: freezeRequests.requestHash,
    })
    .from(freezeRequests)
    .where(and(eq(freezeRequests.actorId, actor), eq(freezeRequests.key, key)));
  if (prior && prior.hash !== hash) {
    throw new RequestError(
      409,
      "FREEZE_ALREADY_COMMITTED",
      "This draft already has a ticket. Open it from home.",
    );
  }
  return prior ? { id: prior.id } : null;
}

const unavailableStart = () =>
  new RequestError(
    409,
    "RESELECT_POOL",
    "Couldn't verify a price for this pool. Reselect the token and try again.",
  );

export async function freezeTicket(
  actor: string,
  input: z.infer<typeof freezeInput>,
) {
  const { key, ...details } = input;
  const requestHash = createHash("sha256")
    .update(JSON.stringify(details))
    .digest("hex");
  const previous = await priorFreeze(db(), actor, key, requestHash);
  if (previous) return previous;

  await requireRate("freeze", actor, 5);
  const asset = verifyOffer(input.offer);
  let sample: Awaited<ReturnType<typeof samplePools>>;
  try {
    sample = await samplePools([asset.pool], false);
  } catch (error) {
    if (error instanceof MarketError) {
      throw new RequestError(
        503,
        "MARKET_UNAVAILABLE",
        "Couldn't check the pool price. Try again in a minute.",
      );
    }
    throw error;
  }
  const pool = sample.pools.get(asset.pool);
  const start = pool && normalizePool(pool, asset, sample.fetch);
  if (!start) throw unavailableStart();

  return db().transaction(async (tx) => {
    // Serialize admission before counting unresolved windows or checking idempotency.
    await tx.execute(sql`select pg_advisory_xact_lock(236821, 1)`);
    const duplicate = await priorFreeze(tx, actor, key, requestHash);
    if (duplicate) return duplicate;
    const [clock] = await tx.execute<{ now: string }>(
      sql`select clock_timestamp()::text as now`,
    );
    const now = Date.parse(clock.now);
    if (!usableStart(start, now)) throw unavailableStart();
    const [capacity] = await tx.execute<{
      all_open: number;
      own_active: number;
      nearby: number;
    }>(sql`
      select count(*) filter (where j.state <> 'complete')::int as all_open,
        count(*) filter (where c.deadline > ${clock.now}::timestamptz and exists (
          select 1 from coldfeet.participations p where p.cooldown_id = c.id and p.actor_id = ${actor}
        ))::int as own_active,
        count(*) filter (where c.deadline > ${clock.now}::timestamptz + interval '290 seconds'
          and c.deadline <= ${clock.now}::timestamptz + interval '300 seconds')::int as nearby
      from coldfeet.jobs j join coldfeet.cooldowns c on c.id = j.cooldown_id
      where j.state <> 'complete' or c.deadline > ${clock.now}::timestamptz
    `);
    if (capacity.own_active >= 10) {
      throw new RequestError(
        409,
        "ACTIVE_LIMIT",
        "You have 10 tickets on ice. Try again once one is ready.",
      );
    }
    if (capacity.all_open >= 100 || capacity.nearby >= 20) {
      throw new RequestError(
        503,
        "COOLDOWN_CAPACITY",
        "The freezer is busy. Try again in a minute.",
      );
    }
    const deadline = new Date(now + FIVE_MINUTES * 1000).toISOString();
    const startsAt = new Date(now).toISOString();
    const [window] = await tx
      .insert(cooldowns)
      .values({ ...asset, startsAt, deadline })
      .returning({ id: cooldowns.id });
    const [participation] = await tx
      .insert(participations)
      .values({
        cooldownId: window.id,
        actorId: actor,
        joinedAt: startsAt,
        side: input.side,
        reason: input.reason,
        note: input.note || null,
      })
      .returning({ id: participations.id });
    await tx
      .insert(observations)
      .values({ ...start, cooldownId: window.id, phase: "start", attempt: 0 });
    await tx.insert(jobs).values({ cooldownId: window.id, runAt: deadline });
    await tx.insert(freezeRequests).values({
      actorId: actor,
      key,
      requestHash,
      participationId: participation.id,
    });
    return participation;
  });
}

function projectObservation(
  row: typeof observations.$inferSelect,
): MarketAttempt {
  return {
    requestedAt: row.requestedAt,
    fetchedAt: row.fetchedAt,
    providerAt: row.providerAt,
    freshness: row.freshness,
    price: row.price,
    reserve: row.reserve,
    activity: row.activity,
    cacheControl: row.cacheControl,
    cacheAgeSeconds: row.cacheAgeSeconds,
  };
}

export async function listTickets(actor: string) {
  return db()
    .select({
      id: participations.id,
      symbol: cooldowns.symbol,
      side: participations.side,
      deadline: cooldowns.deadline,
      ready: sql<boolean>`${cooldowns.deadline} <= statement_timestamp()`,
      revealed: sql<boolean>`${decisions.participationId} is not null`,
    })
    .from(participations)
    .innerJoin(cooldowns, eq(cooldowns.id, participations.cooldownId))
    .leftJoin(decisions, eq(decisions.participationId, participations.id))
    .where(eq(participations.actorId, actor))
    .orderBy(
      asc(
        sql`case when ${decisions.participationId} is not null then 2 when ${cooldowns.deadline} <= statement_timestamp() then 0 else 1 end`,
      ),
      desc(participations.joinedAt),
    )
    .limit(20);
}

export async function getTicket(
  actor: string,
  id: string,
): Promise<TicketView | null> {
  const [owned] = await db()
    .select({
      ticket: participations,
      scope: cooldowns,
      start: observations,
      reflection: decisions.reflection,
      serverNow: sql<string>`statement_timestamp()::text`,
    })
    .from(participations)
    .innerJoin(cooldowns, eq(cooldowns.id, participations.cooldownId))
    .innerJoin(
      observations,
      and(
        eq(observations.cooldownId, cooldowns.id),
        eq(observations.phase, "start"),
      ),
    )
    .leftJoin(decisions, eq(participations.id, decisions.participationId))
    .where(and(eq(participations.id, id), eq(participations.actorId, actor)));
  if (!owned) return null;
  const { ticket, scope, start, reflection } = owned;
  const serverNow = new Date(owned.serverNow).toISOString();
  const view = {
    id,
    name: scope.name,
    symbol: scope.symbol,
    mint: scope.mint,
    pool: scope.pool,
    poolSide: scope.poolSide,
    venue: scope.venue,
    poolCreatedAt: scope.poolCreatedAt,
    side: ticket.side,
    reason: ticket.reason,
    note: ticket.note,
    serverNow,
    startsAt: scope.startsAt,
    deadline: scope.deadline,
    start: projectObservation(start),
  };
  if (Date.parse(scope.deadline) > Date.parse(serverNow))
    return { ...view, state: "active" };
  if (!reflection) return { ...view, state: "ready" };

  const [result] = await db()
    .select({ resolution: resolutions, expiry: observations })
    .from(resolutions)
    .leftJoin(observations, eq(resolutions.observationId, observations.id))
    .where(eq(resolutions.cooldownId, scope.id));
  return {
    ...view,
    state: "opened",
    reflection,
    result: result
      ? {
          timing: result.resolution.timing,
          change: result.resolution.change,
          reserveChange: result.resolution.reserveChange,
          expiry: result.expiry ? projectObservation(result.expiry) : null,
        }
      : null,
  };
}

export async function thawTicket(
  actor: string,
  id: string,
  reflection: Reflection,
) {
  await db().transaction(async (tx) => {
    const [owned] = await tx
      .select({ deadline: cooldowns.deadline })
      .from(participations)
      .innerJoin(cooldowns, eq(participations.cooldownId, cooldowns.id))
      .where(and(eq(participations.id, id), eq(participations.actorId, actor)));
    if (!owned) throw notFound();
    const [clock] = await tx.execute<{ now: string }>(
      sql`select clock_timestamp()::text as now`,
    );
    if (Date.parse(owned.deadline) > Date.parse(clock.now)) {
      throw new RequestError(
        409,
        "STILL_ON_ICE",
        "This ticket is still on ice.",
      );
    }
    await tx
      .insert(decisions)
      .values({
        participationId: id,
        reflection,
        revealedAt: clock.now,
      })
      .onConflictDoNothing();
  });
  const view = await getTicket(actor, id);
  if (!view) throw notFound();
  if (view.state !== "opened")
    throw new RequestError(409, "STILL_ON_ICE", "This ticket is still on ice.");
  return view;
}
