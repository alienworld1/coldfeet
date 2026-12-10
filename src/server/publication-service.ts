import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type {
  Disclosure,
  PublishedStart,
  PublishedTicket,
} from "@/lib/sharing";
import { blindPilotOrder, sharingEnabled } from "./config";
import { db, type Transaction } from "./db";
import { notFound, RequestError } from "./errors";
import {
  charts,
  cooldowns,
  decisions,
  evidenceChecks,
  jobs,
  observations,
  participations,
  publications,
  resolutions,
} from "./schema";
import type { PublicationInput, PublicationState } from "./sharing-input";
import { ownedParticipation, projectObservation } from "./ticket-service";

function projectPublication(
  row?: typeof publications.$inferSelect,
): PublicationState {
  if (!row) return { settings: null, revision: null };
  const settings = {
    slug: row.slug,
    blindConsent: row.blindConsent,
    fields: {
      note: row.includeNote,
      amount: row.includeAmount,
      address: row.includeAddress,
      signature: row.includeSignature,
    },
  };
  const revision = createHash("sha256").update(row.revision).digest("hex");
  return { settings: row.withdrawnAt === null ? settings : null, revision };
}

export async function publicationSettings(actor: string, id: string) {
  const [row] = await db()
    .select({ publication: publications })
    .from(publications)
    .innerJoin(
      participations,
      eq(participations.id, publications.participationId),
    )
    .where(and(eq(participations.actorId, actor), eq(participations.id, id)));
  return projectPublication(row?.publication);
}

async function lockedPublication(tx: Transaction, id: string) {
  // The caller holds the owned participation lock, including when no publication exists.
  const [row] = await tx
    .select()
    .from(publications)
    .where(eq(publications.participationId, id));
  return projectPublication(row);
}

function requireRevision(current: PublicationState, revision: string | null) {
  if (current.revision !== revision) {
    throw new RequestError(
      409,
      "PUBLICATION_CHANGED",
      "Sharing changed. Reload this ticket to review the latest settings.",
    );
  }
}

export function pilotTicket(id: string) {
  return blindPilotOrder().includes(id);
}

export async function publishTicket(
  actor: string,
  id: string,
  input: PublicationInput,
) {
  if (!sharingEnabled()) {
    throw new RequestError(
      503,
      "SHARING_UNAVAILABLE",
      "Publication is unavailable.",
    );
  }
  return db().transaction(async (tx) => {
    const owned = await ownedParticipation(tx, actor, id);
    const current = await lockedPublication(tx, id);
    const [settled] = await tx
      .select({ id: decisions.participationId })
      .from(participations)
      .innerJoin(decisions, eq(decisions.participationId, participations.id))
      .innerJoin(
        resolutions,
        eq(resolutions.cooldownId, participations.cooldownId),
      )
      .where(and(eq(participations.id, id), isNotNull(decisions.reflection)));
    if (!settled || Date.parse(owned.now) < Date.parse(owned.deadline)) {
      throw new RequestError(
        409,
        "TICKET_UNFINISHED",
        "Thaw the ticket after its cooldown and wait for the market result to settle.",
      );
    }
    const values = {
      includeNote: input.fields.note,
      includeAmount: input.fields.amount,
      includeAddress: input.fields.address,
      includeSignature: input.fields.signature,
      blindConsent: input.blindConsent && pilotTicket(id),
    };
    const settings = current.settings;
    if (
      settings &&
      settings.fields.note === values.includeNote &&
      settings.fields.amount === values.includeAmount &&
      settings.fields.address === values.includeAddress &&
      settings.fields.signature === values.includeSignature &&
      settings.blindConsent === values.blindConsent
    ) {
      return current;
    }
    requireRevision(current, input.revision);
    const [published] = await tx
      .insert(publications)
      .values({ participationId: id, ...values })
      .onConflictDoUpdate({
        target: publications.participationId,
        set: {
          ...values,
          revision: sql`excluded.revision`,
          slug: sql`case when ${publications.withdrawnAt} is null then ${publications.slug} else excluded.slug end`,
          publishedAt: sql`case when ${publications.withdrawnAt} is null then ${publications.publishedAt} else excluded.published_at end`,
          withdrawnAt: null,
        },
      })
      .returning();
    return projectPublication(published);
  });
}

export async function withdrawTicket(
  actor: string,
  id: string,
  revision: string | null,
) {
  return db().transaction(async (tx) => {
    await ownedParticipation(tx, actor, id);
    const current = await lockedPublication(tx, id);
    if (!current.settings) return current;
    requireRevision(current, revision);
    const [withdrawn] = await tx
      .update(publications)
      .set({
        withdrawnAt: sql`clock_timestamp()`,
        blindConsent: false,
        revision: sql`gen_random_uuid()`,
      })
      .where(eq(publications.participationId, id))
      .returning();
    return projectPublication(withdrawn);
  });
}

const start = alias(observations, "start");
const expiry = alias(observations, "expiry");
const startColumns = {
  name: cooldowns.name,
  symbol: cooldowns.symbol,
  mint: cooldowns.mint,
  pool: cooldowns.pool,
  poolSide: cooldowns.poolSide,
  venue: cooldowns.venue,
  poolCreatedAt: cooldowns.poolCreatedAt,
  reason: participations.reason,
  side: participations.side,
  duration: cooldowns.duration,
  startsAt: cooldowns.startsAt,
  deadline: cooldowns.deadline,
  note: sql<
    string | null
  >`case when ${publications.includeNote} then ${participations.note} end`,
  amount: sql<
    string | null
  >`case when ${publications.includeAmount} then ${participations.amount}::text end`,
  start,
};
const activePublication = and(
  isNull(publications.withdrawnAt),
  isNotNull(decisions.reflection),
  sql`${cooldowns.deadline} <= statement_timestamp()`,
);

function projectStart(
  row: {
    [key in keyof Omit<PublishedStart, "disclosed">]: key extends "start"
      ? typeof observations.$inferSelect
      : PublishedStart[key];
  } & { note: string | null; amount: string | null },
): PublishedStart {
  return {
    name: row.name,
    symbol: row.symbol,
    mint: row.mint,
    pool: row.pool,
    poolSide: row.poolSide,
    venue: row.venue,
    poolCreatedAt: row.poolCreatedAt,
    reason: row.reason,
    side: row.side,
    duration: row.duration,
    startsAt: row.startsAt,
    deadline: row.deadline,
    start: projectObservation(row.start),
    disclosed: {
      ...(row.note && { note: row.note }),
      ...(row.amount && { amount: row.amount }),
    },
  };
}

export async function nextBlindTicket(after: number) {
  if (!sharingEnabled()) return null;
  const cohort = blindPilotOrder();
  if (!cohort.length) return null;
  const order = sql<number>`array_position(array[${sql.join(
    cohort.map((id) => sql`${id}::uuid`),
    sql`, `,
  )}], ${participations.id})`;
  const [row] = await db()
    .select({
      ...startColumns,
      slug: publications.slug,
      position: order,
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(publications)
    .innerJoin(
      participations,
      eq(participations.id, publications.participationId),
    )
    .innerJoin(cooldowns, eq(cooldowns.id, participations.cooldownId))
    .innerJoin(decisions, eq(decisions.participationId, participations.id))
    .innerJoin(
      start,
      and(eq(start.cooldownId, cooldowns.id), eq(start.phase, "start")),
    )
    .where(
      and(
        activePublication,
        eq(publications.blindConsent, true),
        inArray(participations.id, cohort),
      ),
    )
    .orderBy(sql`(${order} <= ${after})`, order)
    .limit(1);
  return row
    ? {
        ticket: projectStart(row),
        slug: row.slug,
        next: row.total > 1 ? row.position : null,
      }
    : null;
}

export async function publishedTicket(
  slug: string,
  blind = false,
): Promise<PublishedTicket | null> {
  if (!sharingEnabled()) return null;
  const cohort = blind ? blindPilotOrder() : [];
  if (blind && !cohort.length) return null;
  const [row] = await db()
    .select({
      ...startColumns,
      final: decisions.final,
      resolution: resolutions,
      expiry,
      series: charts.series,
      chartState: jobs.state,
      serverNow: sql<string>`statement_timestamp()::text`,
      address: sql<
        string | null
      >`case when ${publications.includeAddress} then ${participations.monitoredAddress} end`,
      signature: sql<
        string | null
      >`case when ${publications.includeSignature} then (
      select found.scan -> 'matches' -> 0 ->> 'signature'
      from coldfeet.evidence_checks found
      where found.participation_id = ${participations.id} and found.outcome = 'found'
        and (
          select latest.effective_outcome from ${evidenceChecks} latest
          where latest.participation_id = ${participations.id} order by latest.sequence desc limit 1
        ) = 'found'
      order by found.sequence desc limit 1
    ) end`,
    })
    .from(publications)
    .innerJoin(
      participations,
      eq(participations.id, publications.participationId),
    )
    .innerJoin(cooldowns, eq(cooldowns.id, participations.cooldownId))
    .innerJoin(decisions, eq(decisions.participationId, participations.id))
    .innerJoin(
      start,
      and(eq(start.cooldownId, cooldowns.id), eq(start.phase, "start")),
    )
    .innerJoin(resolutions, eq(resolutions.cooldownId, cooldowns.id))
    .leftJoin(expiry, eq(expiry.id, resolutions.observationId))
    .leftJoin(charts, eq(charts.cooldownId, cooldowns.id))
    .leftJoin(
      jobs,
      and(eq(jobs.cooldownId, cooldowns.id), eq(jobs.kind, "chart")),
    )
    .where(
      and(
        eq(publications.slug, slug),
        activePublication,
        blind
          ? and(
              eq(publications.blindConsent, true),
              inArray(participations.id, cohort),
            )
          : undefined,
      ),
    );
  if (!row) return null;
  const ticket = projectStart(row);
  const disclosed: Disclosure = {
    ...ticket.disclosed,
    ...(row.address && { address: row.address }),
    ...(row.signature && { signature: row.signature }),
  };
  return {
    ...ticket,
    disclosed,
    serverNow: new Date(row.serverNow).toISOString(),
    final: row.final,
    chart:
      row.chartState !== "complete"
        ? { status: "pending" }
        : row.series
          ? { status: "ready", series: row.series }
          : { status: "failed" },
    result: {
      timing: row.resolution.timing,
      change: row.resolution.change,
      reserveChange: row.resolution.reserveChange,
      expiry: row.expiry ? projectObservation(row.expiry) : null,
    },
  };
}

export async function revealBlindTicket(slug: string) {
  const ticket = await publishedTicket(slug, true);
  if (!ticket) throw notFound();
  return ticket;
}
