import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { IceboxView } from "@/lib/iceboxes";
import type { Asset, Duration } from "@/lib/tickets";
import { db, type Transaction } from "./db";
import { notFound, RequestError } from "./errors";
import { queueCardUpdate } from "./icebox-membership";
import { lockActor } from "./identity-lock";
import { requireRate } from "./rate-limit";
import {
  charts,
  cooldowns,
  iceboxes,
  jobs,
  observations,
  participations,
  resolutions,
  telegramCards,
} from "./schema";
import {
  createWindow,
  insertParticipation,
  type joinInput,
  projectObservation,
  sampleStart,
} from "./ticket-service";

export async function joinIcebox(
  actor: string,
  shareId: string,
  input: z.infer<typeof joinInput>,
) {
  await requireRate("icebox_join", actor, 10);
  return db().transaction(async (tx) => {
    await lockActor(tx, actor);
    const [shared] = await tx
      .select({ id: iceboxes.cooldownId })
      .from(iceboxes)
      .where(eq(iceboxes.shareId, shareId))
      .for("no key update");
    if (!shared) throw notFound();
    const [prior] = await tx
      .select({ id: participations.id })
      .from(participations)
      .where(
        and(
          eq(participations.cooldownId, shared.id),
          eq(participations.actorId, actor),
        ),
      );
    if (prior) return prior;

    const [clock] = await tx.execute<{
      now: string;
      deadline: string;
      open: boolean;
      active: number;
      departed: boolean;
    }>(sql`
      select t.now::text as now, c.deadline::text as deadline, t.now < c.deadline as open,
        (select count(*)::int from coldfeet.participations p
          join coldfeet.cooldowns pc on pc.id = p.cooldown_id
          where p.actor_id = ${actor} and p.ended_early_at is null and pc.deadline > t.now) as active,
        exists (select 1 from coldfeet.icebox_departures
          where cooldown_id = c.id and actor_id = ${actor}) as departed
      from coldfeet.cooldowns c cross join (select clock_timestamp() as now) t
      where c.id = ${shared.id}`);
    if (!clock.open)
      throw new RequestError(409, "WINDOW_EXPIRED", "This Icebox has closed.");
    if (clock.departed)
      throw new RequestError(
        409,
        "ALREADY_JOINED",
        "You already joined this Icebox and deleted your ticket.",
      );
    if (clock.active >= 10)
      throw new RequestError(
        409,
        "ACTIVE_LIMIT",
        "You have 10 tickets on ice. Try again once one is ready.",
      );
    const member = await insertParticipation(
      tx,
      shared.id,
      actor,
      clock.now,
      clock.deadline,
      input,
    );
    await queueCardUpdate(tx, shared.id);
    return member;
  });
}

export async function iceboxTicket(actor: string, shareId: string) {
  const [member] = await db()
    .select({ id: participations.id })
    .from(participations)
    .innerJoin(iceboxes, eq(iceboxes.cooldownId, participations.cooldownId))
    .where(
      and(eq(iceboxes.shareId, shareId), eq(participations.actorId, actor)),
    );
  return member?.id ?? null;
}

export async function getIcebox(shareId: string): Promise<IceboxView | null> {
  const [row] = await db()
    .select({
      scope: {
        name: cooldowns.name,
        symbol: cooldowns.symbol,
        mint: cooldowns.mint,
        pool: cooldowns.pool,
        poolSide: cooldowns.poolSide,
        venue: cooldowns.venue,
        poolCreatedAt: cooldowns.poolCreatedAt,
        duration: cooldowns.duration,
        startsAt: cooldowns.startsAt,
        deadline: cooldowns.deadline,
      },
      serverNow: sql<string>`statement_timestamp()::text`,
      participantCount: sql<number>`(
      (select count(*) from coldfeet.participations p where p.cooldown_id = ${iceboxes.cooldownId}) +
      (select count(*) from coldfeet.icebox_departures d where d.cooldown_id = ${iceboxes.cooldownId})
    )::int`,
      reasonSummary: iceboxes.reasonSummary,
      start: observations,
      resolution: resolutions,
      chart: charts,
      chartState: jobs.state,
    })
    .from(iceboxes)
    .innerJoin(cooldowns, eq(cooldowns.id, iceboxes.cooldownId))
    .innerJoin(
      observations,
      and(
        eq(observations.cooldownId, cooldowns.id),
        eq(observations.phase, "start"),
      ),
    )
    .leftJoin(resolutions, eq(resolutions.cooldownId, cooldowns.id))
    .leftJoin(charts, eq(charts.cooldownId, cooldowns.id))
    .leftJoin(
      jobs,
      and(eq(jobs.cooldownId, cooldowns.id), eq(jobs.kind, "chart")),
    )
    .where(eq(iceboxes.shareId, shareId));
  if (!row) return null;
  const [expiry] = row.resolution?.observationId
    ? await db()
        .select()
        .from(observations)
        .where(eq(observations.id, row.resolution.observationId))
    : [];
  const result = row.resolution;
  return {
    ...row.scope,
    shareId,
    serverNow: new Date(row.serverNow).toISOString(),
    start: projectObservation(row.start),
    participantCount: row.participantCount,
    reasonSummary: row.reasonSummary,
    result: result && {
      timing: result.timing,
      change: result.change,
      reserveChange: result.reserveChange,
      expiry: expiry ? projectObservation(expiry) : null,
    },
    chart:
      row.chartState !== "complete"
        ? { status: "pending" }
        : row.chart?.series
          ? { status: "ready", series: row.chart.series }
          : { status: "failed" },
  };
}

const groupWindow = (
  connection: Transaction | ReturnType<typeof db>,
  key: string,
) =>
  connection
    .select({ shareId: iceboxes.shareId })
    .from(iceboxes)
    .innerJoin(telegramCards, eq(telegramCards.cooldownId, iceboxes.cooldownId))
    .where(eq(iceboxes.creationKey, key));

export async function createGroupIcebox(
  actor: string,
  key: string,
  asset: Asset,
  duration: Duration,
  chatId: string,
  threadId: number | undefined,
) {
  const [prior] = await groupWindow(db(), key);
  if (prior) return prior;
  await requireRate("group_freeze", actor, 5);
  const start = await sampleStart(asset);
  return db().transaction(async (tx) => {
    await lockActor(tx, actor);
    await tx.execute(sql`select pg_advisory_xact_lock(236821, 1)`);
    const [duplicate] = await groupWindow(tx, key);
    if (duplicate) return duplicate;
    const window = await createWindow(tx, actor, asset, start, duration);
    const [shared] = await tx
      .insert(iceboxes)
      .values({
        cooldownId: window.id,
        creatorId: actor,
        creationKey: key,
      })
      .returning({ shareId: iceboxes.shareId });
    await tx
      .insert(telegramCards)
      .values({ cooldownId: window.id, chatId, threadId });
    return shared;
  });
}

export function createdIceboxes(actor: string) {
  return db()
    .select({
      id: iceboxes.shareId,
      name: cooldowns.name,
      symbol: cooldowns.symbol,
      deadline: cooldowns.deadline,
    })
    .from(iceboxes)
    .innerJoin(cooldowns, eq(cooldowns.id, iceboxes.cooldownId))
    .where(eq(iceboxes.creatorId, actor))
    .orderBy(sql`${cooldowns.deadline} desc`)
    .limit(30);
}
