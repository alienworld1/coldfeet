import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { CandleSeries, Duration, PoolSide } from "@/lib/tickets";
import { MarketError, sampleChart } from "./coingecko";
import { db } from "./db";
import { charts, jobs } from "./schema";

type ChartJob = {
  cooldown_id: string;
  attempts: number;
  lease_token: string;
  starts_at: string;
  deadline: string;
  duration: Duration;
  mint: string;
  pool: string;
  pool_side: PoolSide;
};

export async function claimCharts() {
  const lease = randomUUID();
  return db().execute<ChartJob>(sql`
    with available as (
      select j.cooldown_id from coldfeet.jobs j
      where j.kind = 'chart' and ((j.state = 'pending' and j.run_at <= statement_timestamp())
         or (j.state = 'leased' and j.lease_until <= statement_timestamp()))
      order by j.run_at, j.cooldown_id limit 2
      for update of j skip locked
    ), claimed as (
      update coldfeet.jobs j set state = 'leased', attempts = least(j.attempts + 1, 3),
        lease_token = ${lease}, lease_until = clock_timestamp() + interval '90 seconds'
      from available where j.cooldown_id = available.cooldown_id and j.kind = 'chart'
      returning j.cooldown_id, j.attempts, j.lease_token
    )
    select claimed.*, c.starts_at::text, c.deadline::text, c.duration, c.mint, c.pool, c.pool_side
    from claimed join coldfeet.cooldowns c on c.id = claimed.cooldown_id
  `);
}

export async function finishChart(
  job: ChartJob,
  series: CandleSeries | null,
  failure: MarketError | null,
) {
  const partial = series !== null && series.candles.length < series.expected;
  const retry = job.attempts < 2 && (partial || failure?.retryable);
  const delay = Math.max(120_000, failure?.retryAfterMs ?? 0);
  const shouldRetry = Boolean(retry && delay <= 300_000);
  const handled = await db().transaction(async (tx) => {
    const leaseMatch = and(
      eq(jobs.cooldownId, job.cooldown_id),
      eq(jobs.kind, "chart"),
      eq(jobs.state, "leased"),
      eq(jobs.leaseToken, job.lease_token),
    );
    const [lease] = await tx
      .select({ until: jobs.leaseUntil })
      .from(jobs)
      .where(leaseMatch)
      .for("update");
    if (!lease?.until) return false;
    const [clock] = await tx.execute<{ now: string }>(
      sql`select clock_timestamp()::text as now`,
    );
    const now = Date.parse(clock.now);
    if (Date.parse(lease.until) <= now) return false;

    await tx
      .update(jobs)
      .set({
        state: shouldRetry ? "pending" : "complete",
        ...(shouldRetry && { runAt: new Date(now + delay).toISOString() }),
        leaseToken: null,
        leaseUntil: null,
        lastError: failure?.code ?? null,
      })
      .where(leaseMatch);
    await tx
      .insert(charts)
      .values({ cooldownId: job.cooldown_id, series })
      .onConflictDoUpdate({
        target: charts.cooldownId,
        set: { series },
        setWhere: sql`excluded.series is not null and (
          ${charts.series} is null or jsonb_array_length(excluded.series->'candles') >= jsonb_array_length(${charts.series}->'candles')
        )`,
      });
    return true;
  });
  if (handled)
    console.info(
      JSON.stringify({
        event: "chart_job",
        jobId: job.cooldown_id,
        attempt: job.attempts,
        state: shouldRetry ? "retry" : "complete",
        error: failure?.code ?? null,
        observed: series?.candles.length ?? null,
        expected: series?.expected ?? null,
        lagMs: Date.now() - Date.parse(job.deadline),
      }),
    );
  return handled;
}

export async function runChartWorker() {
  const claimed = await claimCharts();
  const results = await Promise.allSettled(
    claimed.map(async (job) => {
      let series: CandleSeries | null = null;
      let failure: MarketError | null = null;
      if (job.attempts <= 2) {
        try {
          series = await sampleChart({
            ...job,
            poolSide: job.pool_side,
            startsAt: job.starts_at,
          });
        } catch (error) {
          if (!(error instanceof MarketError)) throw error;
          failure = error;
        }
      }
      return finishChart(job, series, failure);
    }),
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
  return {
    claimed: claimed.length,
    handled: results.filter(
      (result) => result.status === "fulfilled" && result.value,
    ).length,
  };
}
