import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { ReasonCount } from "@/lib/iceboxes";
import { db, type Transaction } from "./db";
import { notFound } from "./errors";
import {
  iceboxDepartures,
  iceboxes,
  participations,
  telegramCards,
  walletJobs,
} from "./schema";

export function reasonSummary(rows: ReasonCount[]): ReasonCount[] | null {
  if (rows.reduce((total, row) => total + row.count, 0) < 5) return null;
  // A complete snapshot avoids residual categories recoverable from group totals.
  if (rows.some((row) => row.count < 3)) return null;
  return rows.length ? rows : null;
}

export async function queueCardUpdate(
  tx: Transaction,
  cooldownId: string,
  final = false,
) {
  await tx
    .update(telegramCards)
    .set({
      desiredVersion: sql`${telegramCards.desiredVersion} + 1`,
      ...(final && { finalized: true }),
      // Coalesce a burst without pushing an existing Telegram flood-limit delay earlier.
      runAt: sql`greatest(${telegramCards.runAt}, clock_timestamp() + interval '10 seconds')`,
    })
    .where(eq(telegramCards.cooldownId, cooldownId));
}

export async function settleIcebox(tx: Transaction, cooldownId: string) {
  const [shared] = await tx
    .select({ id: iceboxes.cooldownId })
    .from(iceboxes)
    .where(eq(iceboxes.cooldownId, cooldownId))
    .for("no key update");
  if (!shared) return;
  const rows = await tx
    .select({
      reason: participations.reason,
      count: sql<number>`count(*)::int`,
    })
    .from(participations)
    .where(
      and(
        eq(participations.cooldownId, cooldownId),
        eq(participations.shareReason, true),
      ),
    )
    .groupBy(participations.reason)
    .orderBy(participations.reason);
  await tx
    .update(iceboxes)
    .set({ reasonSummary: reasonSummary(rows) })
    .where(eq(iceboxes.cooldownId, cooldownId));
  await queueCardUpdate(tx, cooldownId, true);
}

async function lockMembership(tx: Transaction, actor: string, id: string) {
  const [shared] = await tx.execute<{
    cooldownId: string;
    aggregate: ReasonCount[] | null;
  }>(sql`
    select i.cooldown_id as "cooldownId", i.reason_summary as aggregate
    from coldfeet.iceboxes i join coldfeet.participations p on p.cooldown_id = i.cooldown_id
    where p.actor_id = ${actor} and p.id = ${id}
    for no key update of i
  `);
  if (!shared) return null;
  const [member] = await tx
    .select({ shareReason: participations.shareReason })
    .from(participations)
    .where(and(eq(participations.actorId, actor), eq(participations.id, id)))
    .for("no key update");
  return member && { ...shared, ...member };
}

async function removeSnapshot(tx: Transaction, cooldownId: string) {
  await tx
    .update(iceboxes)
    .set({ reasonSummary: null })
    .where(eq(iceboxes.cooldownId, cooldownId));
  await queueCardUpdate(tx, cooldownId);
}

export async function withdrawReason(actor: string, id: string) {
  await db().transaction(async (tx) => {
    const member = await lockMembership(tx, actor, id);
    if (!member) throw notFound();
    if (!member.shareReason) return;
    await tx
      .update(participations)
      .set({ shareReason: false })
      .where(eq(participations.id, id));
    if (member.aggregate) await removeSnapshot(tx, member.cooldownId);
  });
}

export async function deleteIceboxTicket(
  tx: Transaction,
  actor: string,
  id: string,
) {
  const member = await lockMembership(tx, actor, id);
  if (!member) return false;
  await tx
    .select({ sequence: walletJobs.sequence })
    .from(walletJobs)
    .where(eq(walletJobs.participationId, id))
    .orderBy(walletJobs.sequence)
    .for("update");
  await tx
    .insert(iceboxDepartures)
    .values({ cooldownId: member.cooldownId, actorId: actor })
    .onConflictDoNothing();
  await tx.delete(participations).where(eq(participations.id, id));
  await tx
    .update(iceboxes)
    .set({ creatorId: null })
    .where(
      and(
        eq(iceboxes.cooldownId, member.cooldownId),
        eq(iceboxes.creatorId, actor),
      ),
    );
  // Retain the membership count (including the anonymous departure) and shared evidence.
  if (member.shareReason && member.aggregate)
    await removeSnapshot(tx, member.cooldownId);
  return true;
}
