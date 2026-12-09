import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import { actors } from "@/server/schema";
import {
  deleteTicket,
  freezeInput,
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
import { address, parsePools, WRAPPED_SOL } from "@/server/market-facts";
import { claimWallet, finishWallet } from "@/server/wallet-worker";
import { emptyWalletScan } from "@/server/wallet-scan";
import historical from "./fixtures/solana-swaps.json";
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

  it("validates exact addresses and writes each wallet job in the original Freeze transaction", async () => {
    const [{ id: actor }] = await db().insert(actors).values({}).returning();
    const monitoredAddress = address.parse(historical[0].address);
    const input = { ...payload(), monitoredAddress };
    expect(freezeInput.parse(input).monitoredAddress).toBe(monitoredAddress);
    expect(
      freezeInput.safeParse({ ...input, monitoredAddress: "invalid.sol" })
        .success,
    ).toBe(false);
    vi.mocked(samplePools).mockResolvedValue(sample());
    await testSql`alter table coldfeet.wallet_jobs add constraint test_reject_wallet check (sequence <> 2) not valid`;
    try {
      await expect(freezeTicket(actor, input)).rejects.toThrow();
      expect(await getRecord(actor)).toMatchObject({ tickets: [] });
    } finally {
      await testSql`alter table coldfeet.wallet_jobs drop constraint test_reject_wallet`;
    }
    const [first, second] = await Promise.all([
      freezeTicket(actor, input),
      freezeTicket(actor, input),
    ]);
    expect(first.id).toBe(second.id);
    await expect(
      freezeTicket(actor, {
        ...input,
        monitoredAddress: address.parse(historical[1].address),
      }),
    ).rejects.toMatchObject({ code: "FREEZE_ALREADY_COMMITTED" });
    const scheduled =
      async () => testSql`select j.sequence, extract(epoch from j.run_at - least(c.deadline, p.ended_early_at))::integer as delay
      from coldfeet.wallet_jobs j join coldfeet.participations p on p.id = j.participation_id
      join coldfeet.cooldowns c on c.id = p.cooldown_id where p.id = ${first.id} order by j.sequence`;
    expect(await scheduled()).toEqual([
      { sequence: 1, delay: 30 },
      { sequence: 2, delay: 300 },
      { sequence: 3, delay: 1800 },
    ]);
    const active = await updateTicket(actor, first.id, {
      action: "report",
      value: "bought",
    });
    expect(active.state).toBe("active");
    expect(active).not.toHaveProperty("evidence");
    const ended = await updateTicket(actor, first.id, { action: "endEarly" });
    expect(ended).toMatchObject({
      state: "ended_early",
      deadline: active.deadline,
    });
    expect(ended).not.toHaveProperty("evidence");
    expect(await scheduled()).toEqual([
      { sequence: 1, delay: 30 },
      { sequence: 2, delay: 300 },
      { sequence: 3, delay: 1800 },
    ]);

    const opened = await thawTicket(actor, first.id, "skip");
    expect(opened).toMatchObject({
      evidence: {
        status: "checking",
        address: monitoredAddress,
        endsAt: new Date(ended.endedEarlyAt ?? "").toISOString(),
        history: [],
      },
    });
    expect(
      await updateTicket(actor, first.id, { action: "final", value: "pass" }),
    ).toMatchObject({ final: "pass" });
    expect(await getTicket(owner, first.id)).toBeNull();
    await deleteTicket(actor, first.id);
  });

  it("recovers a persisted wallet scan and appends both reconciliations without overwriting an owner report", async () => {
    const [{ id: actor }] = await db().insert(actors).values({}).returning();
    vi.mocked(samplePools).mockResolvedValue(sample());
    const { id } = await freezeTicket(actor, {
      ...payload(),
      monitoredAddress: address.parse(historical[0].address),
    });
    await updateTicket(actor, id, { action: "adherence", value: "caved" });
    await updateTicket(actor, id, { action: "endEarly" });
    const due = async (sequence: number) => {
      await testSql`update coldfeet.wallet_jobs set run_at = now() - interval '1 second' where participation_id = ${id} and sequence = ${sequence}`;
    };
    await due(1);
    await due(2);
    const leases = (await Promise.all([claimWallet(), claimWallet()])).filter(
      Boolean,
    );
    expect(leases).toHaveLength(1);
    const [firstLease] = leases;
    expect(firstLease.sequence).toBe(1);
    const partial = emptyWalletScan();
    partial.scan.pages = 1;
    partial.cursors = ["cursor"];
    expect(
      await finishWallet(firstLease, partial, { done: false, delayMs: 10_000 }),
    ).toBe(true);
    expect(await claimWallet()).toBeUndefined();
    await due(1);
    const retry = await claimWallet();
    expect(retry.progress?.cursors).toEqual(["cursor"]);
    await testSql`update coldfeet.wallet_jobs set lease_until = now() - interval '1 second' where participation_id = ${id} and sequence = 1`;
    const recovered = await claimWallet();
    expect(recovered.interruptions).toBe(1);
    expect(await finishWallet(retry, partial, { done: true })).toBe(false);
    partial.scan.reachedEnd = true;
    expect(await finishWallet(recovered, partial, { done: true })).toBe(true);

    const reconcile = await claimWallet();
    expect(reconcile.sequence).toBe(2);
    const match = emptyWalletScan();
    match.scan.reachedEnd = true;
    match.scan.matches = [
      {
        signature: historical[0].rpc.transaction.signatures[0],
        blockAt: reconcile.startsAt,
        basis: "finalized_swap",
      },
    ];
    expect(await finishWallet(reconcile, match, { done: true })).toBe(true);
    expect(await getTicket(actor, id)).not.toHaveProperty("evidence");
    expect((await getRecord(actor)).tickets[0].evidence).toBe("checking");
    expect(await thawTicket(actor, id, "skip")).toMatchObject({
      evidence: { status: "found" },
    });

    await due(3);
    const final = await claimWallet();
    expect(final.sequence).toBe(3);
    const failed = emptyWalletScan();
    failed.scan.issues = ["rpc_unavailable"];
    expect(await finishWallet(final, failed, { done: true })).toBe(true);
    expect(await claimWallet()).toBeUndefined();
    expect(await getTicket(actor, id)).toMatchObject({
      adherence: "caved",
      evidence: {
        status: "found",
        recheckAt: null,
        history: [
          { sequence: 1, outcome: "none_found" },
          { sequence: 2, outcome: "found", correction: "found_on_recheck" },
          { sequence: 3, outcome: "inconclusive" },
        ],
      },
    });
    const record = await getRecord(actor);
    expect(record.tickets[0]).not.toHaveProperty("monitoredAddress");
    expect(record.summary.evidence.buy).toMatchObject({
      found: 1,
      both: 1,
      reportedOnly: 0,
      observedOnly: 0,
    });
    await expect(deleteTicket(owner, id)).rejects.toMatchObject({
      status: 404,
    });
    await deleteTicket(actor, id);
    expect(await finishWallet(final, match, { done: true })).toBe(false);
    expect(
      await testSql`select sequence from coldfeet.evidence_checks where participation_id = ${id}`,
    ).toHaveLength(0);
  });

  it("rejects a wallet worker that returns after its ticket was deleted", async () => {
    const [{ id: actor }] = await db().insert(actors).values({}).returning();
    vi.mocked(samplePools).mockResolvedValueOnce(sample());
    const { id } = await freezeTicket(actor, {
      ...payload(),
      monitoredAddress: address.parse(historical[0].address),
    });
    await updateTicket(actor, id, { action: "endEarly" });
    await testSql`update coldfeet.wallet_jobs set run_at = now() - interval '1 second' where participation_id = ${id} and sequence = 1`;
    const lease = await claimWallet();
    expect(lease.participation_id).toBe(id);
    await deleteTicket(actor, id);
    expect(await finishWallet(lease, emptyWalletScan(), { done: true })).toBe(
      false,
    );
    expect(
      await testSql`select sequence from coldfeet.wallet_jobs where participation_id = ${id}`,
    ).toHaveLength(0);
    expect(
      await testSql`select sequence from coldfeet.evidence_checks where participation_id = ${id}`,
    ).toHaveLength(0);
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
