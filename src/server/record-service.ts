import "server-only";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { type RecordMarket, summarizeRecord } from "@/lib/record";
import type { EvidenceStatus } from "@/lib/wallet-evidence";
import { db } from "./db";
import {
  cooldowns,
  decisions,
  evidenceChecks,
  participations,
  resolutions,
} from "./schema";

const market = sql<RecordMarket>`case
  when ${decisions.reflection} is null then 'unopened'
  when ${resolutions.cooldownId} is null then 'pending'
  when ${resolutions.change} is null then 'unavailable'
  when ${resolutions.change} = 0 then 'unchanged'
  when ${resolutions.change} > 0 then 'higher'
  else 'lower'
end`;

export async function getRecord(
  actor: string,
  cursor?: { joinedAt: string; id: string },
) {
  const connection = db();
  const owner = eq(participations.actorId, actor);
  const latest = connection
    .select({ outcome: evidenceChecks.effectiveOutcome })
    .from(evidenceChecks)
    .where(eq(evidenceChecks.participationId, participations.id))
    .orderBy(desc(evidenceChecks.sequence))
    .limit(1)
    .as("latest_wallet_check");
  const evidence = sql<EvidenceStatus>`case
    when ${participations.monitoredAddress} is null then 'unchecked'
    when ${decisions.reflection} is null then 'checking'
    else coalesce(${latest.outcome}::text, 'checking')
  end`;
  const reportedEarly = sql<boolean>`coalesce(
    ${decisions.adherence} = 'caved' or (
      ${decisions.reportedAction}::text = (case when ${participations.side} = 'buy' then 'bought' else 'sold' end)
      and ${decisions.reportedAt} >= ${participations.joinedAt}
      and ${decisions.reportedAt} < least(${participations.endedEarlyAt}, ${cooldowns.deadline})
    ), false)`;
  const pendingState = sql<"active" | "ready" | "ended_early" | null>`case
    when ${decisions.reflection} is not null then null
    when ${participations.endedEarlyAt} is not null then 'ended_early'
    when ${cooldowns.deadline} <= statement_timestamp() then 'ready'
    else 'active'
  end`;
  const [rows, counts] = await Promise.all([
    connection
      .select({
        id: participations.id,
        joinedAt: participations.joinedAt,
        endedEarlyAt: participations.endedEarlyAt,
        side: participations.side,
        reason: participations.reason,
        name: cooldowns.name,
        symbol: cooldowns.symbol,
        duration: cooldowns.duration,
        ready: sql<boolean>`${cooldowns.deadline} <= statement_timestamp()`,
        opened: sql<boolean>`${decisions.reflection} is not null`,
        final: decisions.final,
        market: market.as("market"),
        evidence: evidence.as("evidence"),
        change: sql<
          string | null
        >`case when ${decisions.reflection} is not null then ${resolutions.change}::text end`,
        timing: sql<
          string | null
        >`case when ${decisions.reflection} is not null then ${resolutions.timing} end`,
      })
      .from(participations)
      .innerJoin(cooldowns, eq(cooldowns.id, participations.cooldownId))
      .leftJoin(decisions, eq(decisions.participationId, participations.id))
      .leftJoin(resolutions, eq(resolutions.cooldownId, cooldowns.id))
      .leftJoinLateral(latest, sql`true`)
      .where(
        and(
          owner,
          cursor
            ? sql`(${participations.joinedAt}, ${participations.id}) < (${cursor.joinedAt}::timestamptz, ${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(participations.joinedAt), desc(participations.id))
      .limit(21),
    connection
      .select({
        side: participations.side,
        duration: cooldowns.duration,
        final: decisions.final,
        adherence: decisions.adherence,
        reported: sql<boolean>`${decisions.reportedAction} is not null`,
        market,
        evidence,
        reportedEarly,
        reason: participations.reason,
        pendingState,
        count: count(),
      })
      .from(participations)
      .innerJoin(cooldowns, eq(cooldowns.id, participations.cooldownId))
      .leftJoin(decisions, eq(decisions.participationId, participations.id))
      .leftJoin(resolutions, eq(resolutions.cooldownId, cooldowns.id))
      .leftJoinLateral(latest, sql`true`)
      .where(owner)
      .groupBy(
        participations.side,
        cooldowns.duration,
        decisions.final,
        decisions.adherence,
        sql`${decisions.reportedAction} is not null`,
        market,
        evidence,
        reportedEarly,
        participations.reason,
        pendingState,
      ),
  ]);
  return {
    tickets: rows.slice(0, 20),
    hasMore: rows.length > 20,
    summary: summarizeRecord(counts),
  };
}
