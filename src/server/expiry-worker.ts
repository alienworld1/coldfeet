import "server-only";
import { randomUUID, randomInt } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { MarketAttempt, PoolSide, Timing } from "@/lib/tickets";
import { MarketError, samplePools } from "./coingecko";
import { db } from "./db";
import { settleIcebox } from "./icebox-membership";
import { expiryFacts, normalizePool } from "./market-facts";
import { jobs, observations, resolutions } from "./schema";

export const maxAttempts = 4;
const samplingBudgetMs = 300_000;

type ExpiryJob = {
  cooldown_id: string;
  attempts: number;
  first_failed_at: string | null;
  lease_token: string;
  deadline: string;
  mint: string;
  pool: string;
  pool_side: PoolSide;
  start_price: string;
  start_reserve: string;
};

export async function claimExpiry() {
  const token = randomUUID();
  return db().execute<ExpiryJob>(sql`
    with available as (
      select j.cooldown_id
      from coldfeet.jobs j
      where j.kind = 'expiry' and ((j.state = 'pending' and j.run_at <= statement_timestamp())
         or (j.state = 'leased' and j.lease_until <= statement_timestamp()))
      order by j.run_at, j.cooldown_id
      limit 20
      for update of j skip locked
    ), claimed as (
      update coldfeet.jobs j
      set state = 'leased', attempts = least(j.attempts + 1, 5),
        lease_token = ${token}, lease_until = clock_timestamp() + interval '90 seconds'
      from available where j.cooldown_id = available.cooldown_id and j.kind = 'expiry'
      returning j.cooldown_id, j.attempts, j.first_failed_at::text, j.lease_token
    )
    select claimed.*, c.deadline::text, c.mint, c.pool, c.pool_side,
      o.price::text as start_price, o.reserve::text as start_reserve
    from claimed
    join coldfeet.cooldowns c on c.id = claimed.cooldown_id
    join coldfeet.observations o on o.cooldown_id = claimed.cooldown_id and o.phase = 'start'
  `);
}

function emptyAttempt(requestedAt: string): MarketAttempt {
  return {
    requestedAt,
    fetchedAt: null,
    providerAt: null,
    freshness: "unknown",
    price: null,
    reserve: null,
    activity: "unknown",
    cacheControl: null,
    cacheAgeSeconds: null,
  };
}

type Outcome = {
  observation: MarketAttempt;
  code: string | null;
  retryable: boolean;
  retryAfterMs?: number | null;
  timing?: Timing;
};

function overBudget(job: ExpiryJob, now: number) {
  return (
    job.attempts > maxAttempts ||
    now - Date.parse(job.deadline) > samplingBudgetMs
  );
}

export async function finishExpiry(job: ExpiryJob, outcome: Outcome) {
  const result = await db().transaction(async (tx) => {
    const [lease] = await tx
      .select({ leaseUntil: jobs.leaseUntil })
      .from(jobs)
      .where(
        and(
          eq(jobs.cooldownId, job.cooldown_id),
          eq(jobs.kind, "expiry"),
          eq(jobs.state, "leased"),
          eq(jobs.leaseToken, job.lease_token),
        ),
      )
      .for("update");
    if (!lease) return null;
    const [clock] = await tx.execute<{ now: string }>(
      sql`select clock_timestamp()::text as now`,
    );
    const now = Date.parse(clock.now);
    if (!lease.leaseUntil || Date.parse(lease.leaseUntil) <= now) return null;

    const firstFailedAt = job.first_failed_at ?? clock.now;
    const intervals = [10_000, 30_000, 120_000];
    const nextTarget =
      Date.parse(firstFailedAt) + (intervals[job.attempts - 1] ?? 0);
    const nextRetry =
      Math.max(now + 1000, nextTarget, now + (outcome.retryAfterMs ?? 0)) +
      randomInt(0, 1000);
    const retry =
      outcome.retryable &&
      job.attempts < maxAttempts &&
      nextRetry <= Date.parse(job.deadline) + samplingBudgetMs;

    const [attempt] = await tx
      .insert(observations)
      .values({
        ...outcome.observation,
        cooldownId: job.cooldown_id,
        phase: "expiry",
        attempt: job.attempts,
        errorCode: outcome.code,
      })
      .returning({ id: observations.id });
    if (retry) {
      await tx
        .update(jobs)
        .set({
          state: "pending",
          runAt: new Date(nextRetry).toISOString(),
          firstFailedAt,
          lastError: outcome.code,
          leaseToken: null,
          leaseUntil: null,
        })
        .where(
          and(eq(jobs.cooldownId, job.cooldown_id), eq(jobs.kind, "expiry")),
        );
      return { state: "retry", timing: null };
    }

    const start = {
      ...emptyAttempt(job.deadline),
      price: job.start_price,
      reserve: job.start_reserve,
    };
    const values = expiryFacts(
      start,
      outcome.observation,
      Date.parse(job.deadline),
    );
    const timing = outcome.timing ?? values.timing;
    await tx.insert(resolutions).values({
      cooldownId: job.cooldown_id,
      observationId: attempt.id,
      timing,
      change: timing === "on_time" || timing === "late" ? values.change : null,
      reserveChange:
        outcome.observation.freshness !== "stale" ? values.reserveChange : null,
    });
    await tx
      .update(jobs)
      .set({
        state: "complete",
        lastError: outcome.code,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(
        and(eq(jobs.cooldownId, job.cooldown_id), eq(jobs.kind, "expiry")),
      );
    await settleIcebox(tx, job.cooldown_id);
    return { state: "complete", timing };
  });
  if (!result) return false;
  console.info(
    JSON.stringify({
      event: "expiry_job",
      jobId: job.cooldown_id,
      attempt: job.attempts,
      ...result,
      quality: outcome.observation.freshness,
      error: outcome.code,
      lagMs: outcome.observation.fetchedAt
        ? Date.parse(outcome.observation.fetchedAt) - Date.parse(job.deadline)
        : null,
    }),
  );
  return true;
}

export async function runExpiryWorker() {
  const claimed = await claimExpiry();
  if (!claimed.length) return { claimed: 0, handled: 0 };
  const requestedAt = new Date().toISOString();
  const eligible = claimed.filter(
    (job) => !overBudget(job, Date.parse(requestedAt)),
  );
  let batch: Awaited<ReturnType<typeof samplePools>> | undefined;
  let failure: MarketError | undefined;
  if (eligible.length) {
    try {
      batch = await samplePools(
        eligible.map((job) => job.pool),
        true,
      );
    } catch (error) {
      if (!(error instanceof MarketError)) throw error;
      failure = error;
    }
  }
  let handled = 0;
  for (const job of claimed) {
    let outcome: Outcome;
    const unavailable = emptyAttempt(requestedAt);
    if (overBudget(job, Date.parse(requestedAt))) {
      outcome = {
        observation: unavailable,
        code: "attempts_exhausted",
        retryable: false,
        timing: "failed",
      };
    } else if (failure) {
      outcome = {
        observation: unavailable,
        code: failure.code,
        retryable: failure.retryable,
        retryAfterMs: failure.retryAfterMs,
        timing: "failed",
      };
    } else if (batch) {
      const pool = batch.pools.get(job.pool);
      const observation =
        pool &&
        normalizePool(
          pool,
          {
            pool: job.pool,
            mint: job.mint,
            poolSide: job.pool_side,
          },
          batch.fetch,
        );
      if (
        !observation ||
        Date.parse(batch.fetch.requestedAt) < Date.parse(job.deadline)
      ) {
        outcome = {
          observation: { ...unavailable, ...batch.fetch },
          code: "no_comparable_pool",
          retryable: true,
          timing: "missing",
        };
      } else {
        const code =
          observation.freshness === "stale"
            ? "stale"
            : !observation.price
              ? "missing_price"
              : null;
        outcome = { observation, code, retryable: code !== null };
      }
    } else {
      throw new Error("Expiry batch missing for eligible claim.");
    }
    if (await finishExpiry(job, outcome)) handled++;
  }
  return { claimed: claimed.length, handled };
}
