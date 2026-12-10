import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  adherenceChoices,
  durations,
  finalChoices,
  FIVE_MINUTES,
  reportChoices,
  reasons,
  sides,
  validIntendedAmount,
  type Asset,
  type Duration,
  type MarketAttempt,
  type Reflection,
  type TicketView,
} from "@/lib/tickets";
import { MarketError, samplePools } from "./coingecko";
import { db, type Transaction } from "./db";
import { notFound, RequestError } from "./errors";
import { address, normalizePool, usableStart } from "./market-facts";
import { scheduleWalletChecks, walletEvidence } from "./wallet-evidence";
import { lockActor } from "./identity-lock";
import { deleteIceboxTicket, withdrawReason } from "./icebox-membership";
import { verifyOffer } from "./offer";
import { requireRate } from "./rate-limit";
import {
  charts,
  cooldowns,
  decisions,
  freezeRequests,
  iceboxes,
  jobs,
  observations,
  participations,
  resolutions,
  walletJobs,
} from "./schema";

const intentionFields = {
  side: z.enum(sides),
  amount: z.string().refine(validIntendedAmount).nullish(),
  monitoredAddress: address.nullish(),
  reason: z.string().max(60),
  note: z
    .string()
    .trim()
    .max(500)
    .refine((value) => !value.includes("\0"))
    .optional()
    .default(""),
};
const validReason = (input: { side: "buy" | "sell"; reason: string }) =>
  reasons[input.side].some((reason) => reason === input.reason);

export const freezeInput = z
  .strictObject({
    ...intentionFields,
    key: z.uuid(),
    offer: z.string().min(44).max(3000),
    duration: z.literal(durations).optional(),
    icebox: z.literal(true).optional(),
    shareReason: z.boolean().optional(),
  })
  .refine(validReason);

export const joinInput = z
  .strictObject({
    ...intentionFields,
    shareReason: z.boolean().optional(),
  })
  .refine(validReason);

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
      shareId: iceboxes.shareId,
    })
    .from(freezeRequests)
    .innerJoin(
      participations,
      eq(participations.id, freezeRequests.participationId),
    )
    .leftJoin(iceboxes, eq(iceboxes.cooldownId, participations.cooldownId))
    .where(and(eq(freezeRequests.actorId, actor), eq(freezeRequests.key, key)));
  if (prior && prior.hash !== hash) {
    throw new RequestError(
      409,
      "FREEZE_ALREADY_COMMITTED",
      "This draft already has a ticket. Open it from home.",
    );
  }
  return prior
    ? { id: prior.id, ...(prior.shareId && { shareId: prior.shareId }) }
    : null;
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
  const {
    key,
    offer,
    side,
    reason,
    note,
    amount,
    monitoredAddress,
    duration = FIVE_MINUTES,
  } = input;
  // Preserve the retry hash of tickets committed before duration and amount were added.
  const details = {
    offer,
    side,
    reason,
    note,
    ...(duration !== FIVE_MINUTES && { duration }),
    ...(amount && { amount }),
    ...(monitoredAddress && { monitoredAddress }),
    ...(input.icebox && {
      icebox: true,
      shareReason: input.shareReason === true,
    }),
  };
  const requestHash = createHash("sha256")
    .update(JSON.stringify(details))
    .digest("hex");
  const previous = await priorFreeze(db(), actor, key, requestHash);
  if (previous) return previous;

  await requireRate("freeze", actor, 5);
  const asset = verifyOffer(offer);
  const start = await sampleStart(asset);
  return db().transaction(async (tx) => {
    await lockActor(tx, actor);
    await tx.execute(sql`select pg_advisory_xact_lock(236821, 1)`);
    const duplicate = await priorFreeze(tx, actor, key, requestHash);
    if (duplicate) return duplicate;
    const window = await createWindow(tx, actor, asset, start, duration);
    let shareId: string | undefined;
    if (input.icebox) {
      const [shared] = await tx
        .insert(iceboxes)
        .values({
          cooldownId: window.id,
          creatorId: actor,
          creationKey: key,
        })
        .returning({ shareId: iceboxes.shareId });
      shareId = shared.shareId;
    }
    const participation = await insertParticipation(
      tx,
      window.id,
      actor,
      window.startsAt,
      window.deadline,
      { ...input, shareReason: Boolean(input.icebox && input.shareReason) },
    );
    await tx.insert(freezeRequests).values({
      actorId: actor,
      key,
      requestHash,
      participationId: participation.id,
    });
    return { ...participation, ...(shareId && { shareId }) };
  });
}

export async function sampleStart(asset: Asset) {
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

  return start;
}

export async function createWindow(
  tx: Transaction,
  actor: string,
  asset: Asset,
  start: MarketAttempt,
  duration: Duration,
) {
  const [clock] = await tx.execute<{ now: string }>(
    sql`select clock_timestamp()::text as now`,
  );
  const now = Date.parse(clock.now);
  if (!usableStart(start, now)) throw unavailableStart();
  const deadline = new Date(now + duration * 1000).toISOString();
  const [capacity] = await tx.execute<{
    all_open: number;
    own_active: number;
    nearby: number | null;
  }>(sql`
      select
        (select count(*)::int from coldfeet.jobs
          where kind = 'expiry' and state <> 'complete') as all_open,
        (select count(*)::int from coldfeet.participations p
          join coldfeet.cooldowns c on c.id = p.cooldown_id
          where p.actor_id = ${actor} and p.ended_early_at is null
            and c.deadline > ${clock.now}::timestamptz) as own_active,
        (select max(band.total)::int from (
          select deadline, count(*) over (order by deadline range between current row and interval '10 seconds' following) as total
          from (
            select deadline from coldfeet.cooldowns
            where deadline between ${deadline}::timestamptz - interval '10 seconds' and ${deadline}::timestamptz + interval '10 seconds'
            union all select ${deadline}::timestamptz
          ) deadlines
        ) band where band.deadline <= ${deadline}::timestamptz) as nearby
    `);
  if (capacity.own_active >= 10) {
    throw new RequestError(
      409,
      "ACTIVE_LIMIT",
      "You have 10 tickets on ice. Try again once one is ready.",
    );
  }
  if (capacity.all_open >= 100 || (capacity.nearby ?? 0) > 20) {
    throw new RequestError(
      503,
      "COOLDOWN_CAPACITY",
      "The freezer is busy. Try again in a minute.",
    );
  }
  const startsAt = new Date(now).toISOString();
  const [window] = await tx
    .insert(cooldowns)
    .values({ ...asset, startsAt, deadline, duration })
    .returning({ id: cooldowns.id });
  await tx
    .insert(observations)
    .values({ ...start, cooldownId: window.id, phase: "start", attempt: 0 });
  await tx.insert(jobs).values([
    { cooldownId: window.id, runAt: deadline },
    {
      cooldownId: window.id,
      kind: "chart",
      runAt: new Date(Date.parse(deadline) + 20_000).toISOString(),
    },
  ]);
  return { id: window.id, startsAt, deadline };
}

export async function insertParticipation(
  tx: Transaction,
  cooldownId: string,
  actorId: string,
  joinedAt: string,
  deadline: string,
  input: z.infer<typeof joinInput>,
) {
  const [participation] = await tx
    .insert(participations)
    .values({
      cooldownId,
      actorId,
      joinedAt,
      side: input.side,
      reason: input.reason,
      note: input.note || null,
      amount: input.amount ?? null,
      monitoredAddress: input.monitoredAddress,
      shareReason: input.shareReason,
    })
    .returning({ id: participations.id });
  if (input.monitoredAddress)
    await scheduleWalletChecks(tx, participation.id, deadline);
  return participation;
}

export function projectObservation(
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
    })
    .from(participations)
    .innerJoin(cooldowns, eq(cooldowns.id, participations.cooldownId))
    .leftJoin(decisions, eq(decisions.participationId, participations.id))
    .where(
      and(
        eq(participations.actorId, actor),
        sql`${decisions.reflection} is null and ${participations.endedEarlyAt} is null`,
      ),
    )
    .orderBy(
      asc(
        sql`case when ${cooldowns.deadline} <= statement_timestamp() then 0 else 1 end`,
      ),
      desc(participations.joinedAt),
    )
    .limit(4);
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
      decision: decisions,
      shareId: iceboxes.shareId,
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
    .leftJoin(iceboxes, eq(iceboxes.cooldownId, cooldowns.id))
    .where(and(eq(participations.id, id), eq(participations.actorId, actor)));
  if (!owned) return null;
  const { ticket, scope, start, decision } = owned;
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
    amount: ticket.amount,
    duration: scope.duration,
    endedEarlyAt: ticket.endedEarlyAt,
    adherence: decision?.adherence ?? null,
    reportedAction: decision?.reportedAction ?? null,
    reportedAt: decision?.reportedAt ?? null,
    serverNow,
    startsAt: scope.startsAt,
    ...(owned.shareId && {
      icebox: {
        shareId: owned.shareId,
        joinedAt: ticket.joinedAt,
        shareReason: ticket.shareReason,
      },
    }),
    deadline: scope.deadline,
    start: projectObservation(start),
  };
  if (
    !ticket.endedEarlyAt &&
    Date.parse(scope.deadline) > Date.parse(serverNow)
  )
    return { ...view, state: "active" };
  if (!decision?.reflection)
    return { ...view, state: ticket.endedEarlyAt ? "ended_early" : "ready" };

  const [[result], evidence] = await Promise.all([
    db()
      .select({
        resolution: resolutions,
        expiry: observations,
        chart: charts,
        chartState: jobs.state,
      })
      .from(cooldowns)
      .leftJoin(resolutions, eq(resolutions.cooldownId, cooldowns.id))
      .leftJoin(observations, eq(resolutions.observationId, observations.id))
      .leftJoin(charts, eq(charts.cooldownId, cooldowns.id))
      .leftJoin(
        jobs,
        and(eq(jobs.cooldownId, cooldowns.id), eq(jobs.kind, "chart")),
      )
      .where(eq(cooldowns.id, scope.id)),
    walletEvidence(
      id,
      ticket.monitoredAddress,
      ticket.joinedAt,
      ticket.endedEarlyAt ?? scope.deadline,
    ),
  ]);
  if (!result) return null;
  return {
    ...view,
    state: "opened",
    reflection: decision.reflection,
    final: decision.final,
    evidence,
    chart:
      result.chartState !== "complete"
        ? { status: "pending" }
        : result.chart?.series
          ? { status: "ready", series: result.chart.series }
          : { status: "failed" },
    result: result.resolution
      ? {
          timing: result.resolution.timing,
          change: result.resolution.change,
          reserveChange: result.resolution.reserveChange,
          expiry: result.expiry ? projectObservation(result.expiry) : null,
        }
      : null,
  };
}

export async function ownedParticipation(
  tx: Transaction,
  actor: string,
  id: string,
) {
  const [owned] = await tx.execute<{
    deadline: string;
    endedEarlyAt: string | null;
    monitoredAddress: string | null;
  }>(sql`
    select c.deadline::text, p.ended_early_at::text as "endedEarlyAt", p.monitored_address as "monitoredAddress"
    from coldfeet.participations p join coldfeet.cooldowns c on c.id = p.cooldown_id
    where p.id = ${id} and p.actor_id = ${actor}
    for no key update of p
  `);
  if (!owned) throw notFound();
  const [clock] = await tx.execute<{ now: string }>(
    sql`select clock_timestamp()::text as now`,
  );
  return { ...owned, now: clock.now };
}

async function refreshedTicket(actor: string, id: string) {
  const ticket = await getTicket(actor, id);
  if (!ticket) throw notFound();
  return ticket;
}

export async function thawTicket(
  actor: string,
  id: string,
  reflection: Reflection,
) {
  await db().transaction(async (tx) => {
    const owned = await ownedParticipation(tx, actor, id);
    if (
      !owned.endedEarlyAt &&
      Date.parse(owned.deadline) > Date.parse(owned.now)
    )
      throw new RequestError(
        409,
        "STILL_ON_ICE",
        "This ticket is still on ice.",
      );

    await tx
      .insert(decisions)
      .values({ participationId: id, reflection, revealedAt: owned.now })
      .onConflictDoUpdate({
        target: decisions.participationId,
        set: { reflection, revealedAt: owned.now },
        setWhere: sql`${decisions.reflection} is null`,
      });
  });
  return refreshedTicket(actor, id);
}

export const ticketAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("endEarly") }),
  z.strictObject({ action: z.literal("withdrawReason") }),
  z.strictObject({
    action: z.literal("adherence"),
    value: z.enum(adherenceChoices).nullable(),
  }),
  z.strictObject({
    action: z.literal("report"),
    value: z.enum(reportChoices).nullable(),
  }),
  z.strictObject({ action: z.literal("final"), value: z.enum(finalChoices) }),
]);

export type TicketAction = z.infer<typeof ticketAction>;

export async function updateTicket(
  actor: string,
  id: string,
  input: TicketAction,
) {
  if (input.action === "withdrawReason") {
    await withdrawReason(actor, id);
    return refreshedTicket(actor, id);
  }
  await db().transaction(async (tx) => {
    const owned = await ownedParticipation(tx, actor, id);
    const active =
      !owned.endedEarlyAt && Date.parse(owned.now) < Date.parse(owned.deadline);
    if (input.action === "endEarly") {
      if (active) {
        const endsAt = new Date(owned.now).toISOString();
        await tx
          .update(participations)
          .set({ endedEarlyAt: endsAt })
          .where(eq(participations.id, id));
        if (owned.monitoredAddress) await scheduleWalletChecks(tx, id, endsAt);
      }
      return;
    }

    if (input.action === "final") {
      const [updated] = await tx
        .update(decisions)
        .set({ final: input.value })
        .where(
          and(
            eq(decisions.participationId, id),
            sql`${decisions.reflection} is not null`,
          ),
        )
        .returning({ id: decisions.participationId });
      if (!updated)
        throw new RequestError(
          409,
          "REVEAL_REQUIRED",
          "Open the ticket before recording a final decision.",
        );
      return;
    }
    if (input.action === "adherence" && active && input.value === "held")
      throw new RequestError(
        409,
        "STILL_ON_ICE",
        "Record a held wait once the timer ends.",
      );

    const values =
      input.action === "adherence"
        ? { adherence: input.value }
        : {
            reportedAction: input.value,
            reportedAt: input.value ? owned.now : null,
          };
    await tx
      .insert(decisions)
      .values({ participationId: id, ...values })
      .onConflictDoUpdate({
        target: decisions.participationId,
        set:
          input.action === "report"
            ? {
                ...values,
                reportedAt: sql`case when ${decisions.reportedAction} is not distinct from ${input.value} then ${decisions.reportedAt} else ${input.value ? owned.now : null}::timestamptz end`,
              }
            : values,
      });
  });
  return refreshedTicket(actor, id);
}

export async function deleteTicket(actor: string, id: string) {
  await db().transaction(async (tx) => {
    await lockActor(tx, actor);
    if (await deleteIceboxTicket(tx, actor, id)) return;
    const [owned] = await tx
      .select({ cooldownId: participations.cooldownId })
      .from(participations)
      .where(and(eq(participations.id, id), eq(participations.actorId, actor)))
      .for("no key update");
    if (!owned) throw notFound();

    // Lock the jobs before cascading to their results. An in-flight request
    // may finish its HTTP read, but then it has no lease row to write through.
    await tx
      .select({ sequence: walletJobs.sequence })
      .from(walletJobs)
      .where(eq(walletJobs.participationId, id))
      .orderBy(walletJobs.sequence)
      .for("update");
    await tx
      .select({ kind: jobs.kind })
      .from(jobs)
      .where(eq(jobs.cooldownId, owned.cooldownId))
      .orderBy(jobs.kind)
      .for("update");
    const [removed] = await tx
      .delete(cooldowns)
      .where(eq(cooldowns.id, owned.cooldownId))
      .returning({ id: cooldowns.id });
    if (!removed) throw notFound();
  });
}

export async function currentMarket(actor: string, id: string) {
  const ticket = await getTicket(actor, id);
  if (!ticket) throw notFound();
  await requireRate("current_market", actor, 6);
  const sample = await samplePools([ticket.pool], false);
  const pool = sample.pools.get(ticket.pool);
  const observation = pool && normalizePool(pool, ticket, sample.fetch);
  if (!observation)
    throw new RequestError(
      503,
      "POOL_UNAVAILABLE",
      "The tracked pool is unavailable.",
    );
  return observation;
}
