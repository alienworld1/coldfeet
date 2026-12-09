import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { db } from "./db";
import { evidenceChecks, walletJobs } from "./schema";
import { reconcileWalletCheck } from "./wallet-evidence";
import type { WalletWindow } from "./wallet-attribution";
import {
  advanceWalletScan,
  emptyWalletScan,
  type WalletScanProgress,
} from "./wallet-scan";

type WalletJob = WalletWindow & {
  participation_id: string;
  sequence: number;
  lease_token: string;
  interruptions: number;
  progress: WalletScanProgress | null;
};

export async function claimWallet() {
  const lease = randomUUID();
  const [job] = await db().execute<WalletJob>(sql`
    with available as (
      select j.participation_id, j.sequence
      from coldfeet.wallet_jobs j
      where ((j.state = 'pending' and j.run_at <= statement_timestamp())
        or (j.state = 'leased' and j.lease_until <= statement_timestamp()))
        and not exists (
          select 1 from coldfeet.wallet_jobs prior where prior.participation_id = j.participation_id
          and prior.sequence < j.sequence and prior.state <> 'complete'
        )
      order by j.run_at, j.participation_id, j.sequence limit 1
      for update of j skip locked
    ), claimed as (
      update coldfeet.wallet_jobs j set state = 'leased',
        interruptions = j.interruptions + (case when j.state = 'leased' then 1 else 0 end),
        lease_token = ${lease}, lease_until = clock_timestamp() + interval '90 seconds'
      from available where (j.participation_id, j.sequence) = (available.participation_id, available.sequence)
      returning j.participation_id, j.sequence, j.lease_token, j.interruptions, j.progress
    )
    select claimed.*, p.monitored_address as address, c.mint, p.side, p.joined_at::text as "startsAt",
      least(c.deadline, p.ended_early_at)::text as "endsAt"
    from claimed
    join coldfeet.participations p on p.id = claimed.participation_id
    join coldfeet.cooldowns c on c.id = p.cooldown_id
  `);
  return job;
}

export async function finishWallet(
  job: WalletJob,
  progress: WalletScanProgress,
  next: Awaited<ReturnType<typeof advanceWalletScan>>,
) {
  return db().transaction(async (tx) => {
    const key = and(
      eq(walletJobs.participationId, job.participation_id),
      eq(walletJobs.sequence, job.sequence),
    );
    const [owned] = await tx
      .update(walletJobs)
      .set({
        state: next.done ? "complete" : "pending",
        ...(next.done
          ? {}
          : {
              runAt: sql`clock_timestamp() + ${next.delayMs} * interval '1 millisecond'`,
            }),
        progress: next.done ? null : progress,
        interruptions: 0,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(
        and(
          key,
          eq(walletJobs.state, "leased"),
          eq(walletJobs.leaseToken, job.lease_token),
          gt(walletJobs.leaseUntil, sql`clock_timestamp()`),
        ),
      )
      .returning({ id: walletJobs.participationId });
    if (!owned) return false;
    if (next.done) {
      const previous = await tx
        .select({
          outcome: evidenceChecks.outcome,
          effectiveOutcome: evidenceChecks.effectiveOutcome,
          scan: evidenceChecks.scan,
        })
        .from(evidenceChecks)
        .where(eq(evidenceChecks.participationId, job.participation_id))
        .orderBy(asc(evidenceChecks.sequence));
      await tx.insert(evidenceChecks).values({
        participationId: job.participation_id,
        sequence: job.sequence,
        address: job.address,
        side: job.side,
        startsAt: job.startsAt,
        endsAt: job.endsAt,
        scan: progress.scan,
        ...reconcileWalletCheck(progress.scan, previous),
      });
    }
    return true;
  });
}

export async function runWalletWorker(stopAt: number) {
  if (Date.now() >= stopAt) return { claimed: 0, handled: 0 };
  const job = await claimWallet();
  if (!job) return { claimed: 0, handled: 0 };
  const progress = job.progress ?? emptyWalletScan();
  const interrupted = job.interruptions >= 3;
  if (interrupted) progress.scan.issues.push("interrupted");
  const result = interrupted
    ? { done: true as const }
    : await advanceWalletScan(progress, job, stopAt);
  const handled = await finishWallet(job, progress, result);
  if (handled)
    console.info(
      JSON.stringify({
        event: "wallet_job",
        sequence: job.sequence,
        state: result.done ? "complete" : "pending",
        pages: progress.scan.pages,
        transactionsChecked: progress.scan.transactionsChecked,
        issues: progress.scan.issues,
      }),
    );
  return { claimed: 1, handled: Number(handled) };
}
