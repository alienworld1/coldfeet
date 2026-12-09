import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import { actors } from "@/server/schema";
import {
  deleteTicket,
  freezeTicket,
  getTicket,
  thawTicket,
  updateTicket,
} from "@/server/ticket-service";
import { claimCharts, finishChart } from "@/server/chart-worker";
import { getRecord } from "@/server/record-service";
import { issueOffer } from "@/server/offer";
import {
  claimExpiry,
  finishExpiry,
  runExpiryWorker,
} from "@/server/expiry-worker";
import { MarketError, samplePools } from "@/server/coingecko";
import { parsePools, WRAPPED_SOL } from "@/server/market-facts";
import type { Asset, MarketAttempt } from "@/lib/tickets";

vi.mock("@/server/coingecko", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/coingecko")>();
  return { ...real, samplePools: vi.fn() };
});

const testUrl = process.env.TEST_DATABASE_URL;
const asset: Asset = {
  name: "Solana",
  symbol: "SOL",
  mint: WRAPPED_SOL,
  venue: "Fixture DEX",
  pool: "11111111111111111111111111111111",
  poolSide: "base",
  poolCreatedAt: null,
};
const quote = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function sample(price = "100") {
  const now = new Date().toISOString();
  const [pool] = parsePools([
    {
      type: "pool",
      id: `solana_${asset.pool}`,
      attributes: {
        address: asset.pool,
        reserve_in_usd: "20000",
        base_token_price_usd: price,
      },
      relationships: {
        base_token: { data: { id: `solana_${asset.mint}` } },
        quote_token: { data: { id: `solana_${quote}` } },
      },
    },
  ]);
  return {
    pools: new Map([[asset.pool, pool]]),
    fetch: {
      requestedAt: now,
      fetchedAt: now,
      cacheAgeSeconds: null,
      cacheControl: null,
    },
  };
}

function expiry(): MarketAttempt {
  return {
    ...sample().fetch,
    providerAt: null,
    freshness: "unknown",
    activity: "active",
    price: "105",
    reserve: "20400",
  };
}

describe.skipIf(!testUrl)("isolated PostgreSQL ticket lifecycle", () => {
  let owner: string;
  let stranger: string;
  let testSql: ReturnType<typeof postgres>;
  const payload = () => ({
    key: randomUUID(),
    offer: issueOffer(asset),
    side: "buy" as const,
    reason: "It's pumping.",
    note: "Keep this private.",
  });

  beforeAll(async () => {
    if (!testUrl) throw new Error("Missing TEST_DATABASE_URL.");
    const url = new URL(testUrl);
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.pathname.endsWith("_test")
    ) {
      throw new Error("Use the dedicated local _test database.");
    }
    process.env.DATABASE_URL = testUrl;
    process.env.RATE_LIMIT_HASH_SECRET = "01".repeat(32);
    testSql = postgres(testUrl);
    await migrate(db(), {
      migrationsFolder: "drizzle",
      migrationsSchema: "drizzle",
    });
    await testSql`truncate coldfeet.actors, coldfeet.cooldowns, coldfeet.rate_buckets cascade`;
    const [first, second] = await db()
      .insert(actors)
      .values([{}, {}])
      .returning();
    owner = first.id;
    stranger = second.id;
  });

  afterAll(async () => {
    await testSql?.end();
  });

  async function backdate(id: string, lagSeconds = 1) {
    const [window] =
      await testSql`select cooldown_id from coldfeet.participations where id = ${id}`;
    await testSql`update coldfeet.cooldowns set starts_at = now() - (duration + ${lagSeconds}) * interval '1 second',
      deadline = now() - ${lagSeconds} * interval '1 second' where id = ${window.cooldown_id}`;
    await testSql`update coldfeet.jobs set run_at = now() - interval '1 second' where cooldown_id = ${window.cooldown_id} and kind = 'expiry'`;
    return window.cooldown_id;
  }

  it("commits a single ticket and job across concurrent retries and isolates the owner", async () => {
    vi.mocked(samplePools).mockResolvedValue(sample());
    const input = payload();
    const [a, b] = await Promise.all([
      freezeTicket(owner, input),
      freezeTicket(owner, input),
    ]);
    expect(a.id).toBe(b.id);
    vi.mocked(samplePools).mockRejectedValueOnce(
      new Error("Retry must not call the provider"),
    );
    expect(await freezeTicket(owner, input)).toEqual(a);
    vi.mocked(samplePools).mockReset();
    await expect(
      freezeTicket(owner, { ...input, note: "Different" }),
    ).rejects.toMatchObject({ code: "FREEZE_ALREADY_COMMITTED" });
    expect(await getTicket(owner, a.id)).toMatchObject({
      state: "active",
      reason: input.reason,
      note: input.note,
    });
    expect(await getTicket(stranger, a.id)).toBeNull();
    await expect(thawTicket(stranger, a.id, "skip")).rejects.toMatchObject({
      status: 404,
    });
    await expect(thawTicket(owner, a.id, "skip")).rejects.toMatchObject({
      code: "STILL_ON_ICE",
    });
    expect(await claimExpiry()).toHaveLength(0);
    const [counts] =
      await testSql`select (select count(*)::int from coldfeet.jobs) as jobs,
      (select count(*)::int from coldfeet.observations) as observations, (select count(*)::int from coldfeet.participations) as participations`;
    expect(counts).toEqual({ jobs: 2, observations: 1, participations: 1 });
  });

  it("leaves no partial ticket when a price is unusable or the job insert fails", async () => {
    vi.mocked(samplePools).mockResolvedValueOnce(sample("0"));
    await expect(freezeTicket(owner, payload())).rejects.toMatchObject({
      code: "RESELECT_POOL",
    });
    await testSql`alter table coldfeet.jobs add constraint test_reject_jobs check (attempts > 0) not valid`;
    try {
      vi.mocked(samplePools).mockResolvedValueOnce(sample());
      await expect(freezeTicket(stranger, payload())).rejects.toBeDefined();
      const [count] =
        await testSql`select count(*)::int from coldfeet.cooldowns`;
      expect(count.count).toBe(1);
    } finally {
      await testSql`alter table coldfeet.jobs drop constraint test_reject_jobs`;
    }
  });

  it("reclaims interrupted leases, refuses a stale write, and reveals only after an answer", async () => {
    vi.mocked(samplePools).mockResolvedValueOnce(sample());
    const { id } = await freezeTicket(stranger, payload());
    const window = await backdate(id);
    const batches = await Promise.all([claimExpiry(), claimExpiry()]);
    const [old] = batches.flat();
    expect(batches.flat()).toHaveLength(1);
    await testSql`update coldfeet.jobs set lease_until = now() - interval '1 second' where cooldown_id = ${window} and kind = 'expiry'`;
    expect(
      await finishExpiry(old, {
        observation: expiry(),
        code: null,
        retryable: false,
      }),
    ).toBe(false);
    const [current] = await claimExpiry();
    expect(current.lease_token).not.toBe(old.lease_token);
    expect(
      await finishExpiry(old, {
        observation: expiry(),
        code: null,
        retryable: false,
      }),
    ).toBe(false);
    expect(
      await finishExpiry(current, {
        observation: expiry(),
        code: null,
        retryable: false,
      }),
    ).toBe(true);
    expect(
      await finishExpiry(current, {
        observation: expiry(),
        code: null,
        retryable: false,
      }),
    ).toBe(false);
    const hidden = await getTicket(stranger, id);
    expect(hidden).toMatchObject({ state: "ready" });
    expect(hidden).not.toHaveProperty("result");
    expect(JSON.stringify(hidden)).not.toContain('"105"');
    expect(await thawTicket(stranger, id, "thinking")).toMatchObject({
      state: "opened",
      reflection: "thinking",
      result: { change: "5" },
    });
    expect(await thawTicket(stranger, id, "skip")).toMatchObject({
      reflection: "thinking",
    });
    const [count] =
      await testSql`select count(*)::int from coldfeet.resolutions where cooldown_id = ${window}`;
    expect(count.count).toBe(1);
  });

  it("retains transient attempts, shows pending after skip, and classifies the retry as late", async () => {
    vi.mocked(samplePools).mockResolvedValueOnce(sample());
    const { id } = await freezeTicket(stranger, payload());
    const window = await backdate(id, 70);
    vi.mocked(samplePools).mockRejectedValueOnce(
      new MarketError("budget", 30_000),
    );
    expect(await runExpiryWorker()).toEqual({ claimed: 1, handled: 1 });
    expect(await thawTicket(stranger, id, "skip")).toMatchObject({
      state: "opened",
      result: null,
    });
    const [lease] =
      await testSql`select state, extract(epoch from run_at - now()) as wait from coldfeet.jobs where cooldown_id = ${window} and kind = 'expiry'`;
    expect(lease.state).toBe("pending");
    expect(Number(lease.wait)).toBeGreaterThan(29);
    await testSql`update coldfeet.jobs set run_at = now() - interval '1 second' where cooldown_id = ${window} and kind = 'expiry'`;
    vi.mocked(samplePools).mockResolvedValueOnce(sample("99"));
    await runExpiryWorker();
    expect(await getTicket(stranger, id)).toMatchObject({
      result: { timing: "late", change: "-1" },
    });
    const history = await db().execute(
      sql`select error_code from coldfeet.observations where cooldown_id = ${window} and phase='expiry' order by attempt`,
    );
    expect([...history]).toEqual([
      { error_code: "budget" },
      { error_code: null },
    ]);
  });
  it("settles a permanent provider failure while keeping the response available", async () => {
    vi.mocked(samplePools).mockResolvedValueOnce(sample());
    const { id } = await freezeTicket(stranger, payload());
    await backdate(id);
    vi.mocked(samplePools).mockRejectedValueOnce(
      new MarketError("unauthorized"),
    );
    expect(await runExpiryWorker()).toEqual({ claimed: 1, handled: 1 });
    expect(await getTicket(stranger, id)).not.toHaveProperty("result");
    expect(await thawTicket(stranger, id, "pass")).toMatchObject({
      state: "opened",
      reflection: "pass",
      result: {
        timing: "failed",
        change: null,
        expiry: { price: null, fetchedAt: null },
      },
    });
    expect(await claimExpiry()).toHaveLength(0);
  });

  it("keeps early exit, reports, skip and final decisions independent", async () => {
    vi.mocked(samplePools).mockResolvedValueOnce(sample());
    const { id } = await freezeTicket(owner, {
      ...payload(),
      side: "sell",
      reason: "It's tanking.",
      amount: "12.34",
      duration: 86400,
    });
    const active = await getTicket(owner, id);
    expect(active).toMatchObject({
      state: "active",
      amount: "12.34",
      duration: 86400,
    });
    await expect(
      updateTicket(owner, id, { action: "final", value: "pass" }),
    ).rejects.toMatchObject({ status: 409 });
    const report = await updateTicket(owner, id, {
      action: "report",
      value: "sold",
    });
    expect(report).toMatchObject({
      state: "active",
      adherence: null,
      reportedAction: "sold",
      endedEarlyAt: null,
    });
    expect(
      await updateTicket(owner, id, { action: "report", value: "sold" }),
    ).toMatchObject({ reportedAt: report.reportedAt });
    await updateTicket(owner, id, { action: "adherence", value: "caved" });
    const ended = await updateTicket(owner, id, { action: "endEarly" });
    expect(ended).toMatchObject({
      state: "ended_early",
      deadline: active?.deadline,
      adherence: "caved",
    });
    expect(ended.endedEarlyAt).not.toBeNull();
    expect(ended).not.toHaveProperty("chart");
    expect(await thawTicket(owner, id, "skip")).toMatchObject({
      state: "opened",
      reflection: "skip",
      final: null,
    });
    expect(
      await updateTicket(owner, id, { action: "final", value: "proceed" }),
    ).toMatchObject({
      reflection: "skip",
      final: "proceed",
      adherence: "caved",
      reportedAction: "sold",
      chart: { status: "pending" },
    });
    expect(
      await deleteTicket(stranger, id).catch((error: unknown) => error),
    ).toMatchObject({ status: 404 });
    expect(await getRecord(stranger)).not.toMatchObject({
      tickets: expect.arrayContaining([expect.objectContaining({ id })]),
    });
    expect((await getRecord(owner)).summary).toMatchObject({
      windowLabel: "Mixed durations",
      reported: 1,
      caved: 1,
      decisions: { sell: { proceed: 1, total: 1 } },
    });
  });

  it("retains a partial chart on a failed retry and refuses a write after deletion", async () => {
    vi.mocked(samplePools).mockResolvedValueOnce(sample());
    const { id } = await freezeTicket(owner, { ...payload(), duration: 3600 });
    const cooldown = await backdate(id, 120);
    await testSql`update coldfeet.jobs set run_at = now() - interval '1 second' where cooldown_id = ${cooldown} and kind = 'chart'`;
    const [old] = await claimCharts();
    expect(old.cooldown_id).toBe(cooldown);
    expect(
      await finishChart(
        old,
        {
          candles: [],
          expected: 59,
          intervalMinutes: 1,
          fetchedAt: new Date().toISOString(),
          extrema: null,
        },
        null,
      ),
    ).toBe(true);
    await testSql`update coldfeet.jobs set run_at = now() - interval '1 second' where cooldown_id = ${cooldown} and kind = 'chart'`;
    const [retry] = await claimCharts();
    expect(await finishChart(old, null, new MarketError("timeout"))).toBe(
      false,
    );
    expect(await finishChart(retry, null, new MarketError("upstream"))).toBe(
      true,
    );
    expect(await getTicket(owner, id)).not.toHaveProperty("chart");
    expect(await thawTicket(owner, id, "pass")).toMatchObject({
      chart: { status: "ready", series: { expected: 59 } },
    });
    const [expiryLease] = await claimExpiry();
    await deleteTicket(owner, id);
    expect(
      await finishExpiry(expiryLease, {
        observation: expiry(),
        code: null,
        retryable: false,
      }),
    ).toBe(false);
    expect(await finishChart(retry, null, new MarketError("timeout"))).toBe(
      false,
    );
    expect(await getTicket(owner, id)).toBeNull();
    const removed =
      await testSql`select (select count(*) from coldfeet.jobs where cooldown_id = ${cooldown})::int as jobs,
      (select count(*) from coldfeet.charts where cooldown_id = ${cooldown})::int as charts`;
    expect(removed[0]).toEqual({ jobs: 0, charts: 0 });
  });

  it("keeps summaries over the whole record while paginating newest-first", async () => {
    await testSql`with windows as (
        insert into coldfeet.cooldowns (mint,pool,pool_side,name,symbol,starts_at,deadline)
        select ${asset.mint},${asset.pool},'base','Solana','SOL',now(),now()+interval '5 minutes'
        from generate_series(1, 21)
        returning id
      )
      insert into coldfeet.participations (cooldown_id, actor_id, joined_at, side, reason)
      select id, ${owner}, date_trunc('milliseconds', now()), 'buy', 'It''s pumping.' from windows`;
    const recent = await getRecord(owner);
    const cursor = recent.tickets.at(-1);
    if (!cursor) throw new Error("Missing record cursor");
    const older = await getRecord(owner, cursor);
    expect(recent.tickets).toHaveLength(20);
    expect(recent.hasMore).toBe(true);
    expect(older.hasMore).toBe(false);
    expect(older.summary).toEqual(recent.summary);
    const ids = [...recent.tickets, ...older.tickets].map(({ id }) => id);
    expect(new Set(ids).size).toBe(recent.summary.total);
  });
});
