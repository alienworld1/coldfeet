import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { randomBytes, randomUUID } from "node:crypto";
import { GrammyError } from "grammy";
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
import { MarketError, samplePools, searchAssets } from "@/server/coingecko";
import { address, parsePools, WRAPPED_SOL } from "@/server/market-facts";
import { claimWallet, finishWallet } from "@/server/wallet-worker";
import { emptyWalletScan } from "@/server/wallet-scan";
import historical from "./fixtures/solana-swaps.json";
import type { Asset, MarketAttempt } from "@/lib/tickets";

import {
  createGroupIcebox,
  getIcebox,
  joinIcebox,
} from "@/server/icebox-service";
import { POST as telegramWebhook } from "@/app/api/telegram/webhook/route";
import { telegramBot } from "@/server/telegram-bot";
import { claimTelegramCards, deliverCard } from "@/server/telegram-cards";
import {
  accessOptions,
  confirmConnect,
  finalizeLink,
  issueAccess,
  issueConnect,
  presentConnect,
  telegramActor,
} from "@/server/telegram-identity";
import { hashCredential, insertSession, readSession } from "@/server/session";
import { runTelegramWorker } from "@/server/telegram-worker";
import {
  nextBlindTicket,
  publicationSettings,
  publishedTicket,
  publishTicket,
  withdrawTicket,
} from "@/server/publication-service";

const browserCookies = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get size() {
      return browserCookies.size;
    },
    get: (name: string) => ({ value: browserCookies.get(name) }),
    set: (name: string, value: string) => {
      browserCookies.set(name, value);
    },
  }),
}));

vi.mock("@/server/coingecko", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/coingecko")>();
  return { ...real, samplePools: vi.fn(), searchAssets: vi.fn() };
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
    await testSql`truncate coldfeet.actors, coldfeet.cooldowns, coldfeet.rate_buckets, coldfeet.telegram_updates cascade`;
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

  it("shares CoinGecko backoff and preserves the expiry budget when search is capped", async () => {
    const { samplePools, sampleWalletPage } =
      await vi.importActual<typeof import("@/server/coingecko")>(
        "@/server/coingecko",
      );
    const fetchProvider = vi.fn(async () => Response.json({ data: [] }));
    const endpointArgs = [asset.mint, new URLSearchParams()] as const;
    vi.stubGlobal("fetch", fetchProvider);
    vi.stubEnv("COINGECKO_API_KEY", "isolated-fixture-key");
    try {
      fetchProvider.mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": "90" } }),
      );
      await expect(sampleWalletPage(...endpointArgs)).rejects.toMatchObject({
        code: "budget",
        retryAfterMs: 90_000,
      });
      await expect(samplePools([asset.pool], true)).rejects.toMatchObject({
        code: "budget",
        retryAfterMs: expect.any(Number),
      });
      await expect(samplePools([asset.pool], false)).rejects.toMatchObject({
        code: "budget",
      });
      expect(fetchProvider).toHaveBeenCalledTimes(1);

      await testSql`update coldfeet.provider_backoff set resume_at = now() - interval '1 second' where provider = 'coingecko'`;
      await testSql`insert into coldfeet.rate_buckets (scope, key, minute, count)
        select 'coingecko', 'interactive', floor(extract(epoch from now()) / 60)::integer + minutes.ahead, 60
        from generate_series(0, 1) as minutes(ahead)
        on conflict (scope, key, minute) do update set count = excluded.count`;
      await expect(samplePools([asset.pool], false)).rejects.toMatchObject({
        code: "budget",
      });
      await expect(samplePools([asset.pool], true)).resolves.toMatchObject({
        pools: new Map(),
      });
      expect(fetchProvider).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await testSql`delete from coldfeet.provider_backoff`;
      await testSql`delete from coldfeet.rate_buckets where scope = 'coingecko'`;
    }
  });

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

  async function freshActor() {
    const [actor] = await db().insert(actors).values({}).returning();
    return actor.id;
  }

  async function sharedWindow(actor: string, consent = false) {
    vi.mocked(samplePools).mockResolvedValue(sample());
    const input = { ...payload(), icebox: true as const, shareReason: consent };
    const frozen = await freezeTicket(actor, input);
    expect(await freezeTicket(actor, input)).toEqual(frozen);
    if (!("shareId" in frozen) || !frozen.shareId)
      throw new Error("No share ID");
    return { ticket: frozen.id, shareId: frozen.shareId };
  }

  const privateJoin = {
    side: "sell" as const,
    reason: "It's tanking.",
    shareReason: true,
    note: "Personal Icebox note",
    amount: "222.11",
    monitoredAddress: address.parse(WRAPPED_SOL),
  };

  it("locks a shared join through the database deadline and keeps late joins private", async () => {
    const creator = await freshActor();
    const late = await freshActor();
    const { shareId, ticket } = await sharedWindow(creator);
    const [first, second] = await Promise.all([
      joinIcebox(late, shareId, privateJoin),
      joinIcebox(late, shareId, privateJoin),
    ]);
    expect(first).toEqual(second);
    const personal = await getTicket(late, first.id);
    const window = await getIcebox(shareId);
    expect(window?.participantCount).toBe(2);
    expect(personal?.deadline).toBe(window?.deadline);
    expect(Date.parse(personal?.icebox?.joinedAt ?? "")).toBeGreaterThan(
      Date.parse(window?.startsAt ?? ""),
    );
    expect(await getTicket(creator, first.id)).toBeNull();
    expect(await getTicket(late, ticket)).toBeNull();
    const publicData = JSON.stringify(window);
    for (const value of [
      privateJoin.note,
      privateJoin.amount,
      first.id,
      ticket,
      late,
      privateJoin.reason,
    ]) {
      expect(publicData).not.toContain(value);
    }
    const [{ cooldown_id: id }] =
      await testSql`select cooldown_id from coldfeet.iceboxes where share_id = ${shareId}`;
    const jobs =
      await testSql`select kind::text from coldfeet.jobs where cooldown_id = ${id} order by kind`;
    expect(jobs.map(({ kind }) => kind)).toEqual(["chart", "expiry"]);
    const wallet =
      await testSql`select run_at from coldfeet.wallet_jobs where participation_id = ${first.id} order by sequence`;
    expect(wallet).toHaveLength(3);
    const old = await updateTicket(late, first.id, { action: "endEarly" });
    expect(old.endedEarlyAt).toBeTruthy();
    expect((await getTicket(creator, ticket))?.state).toBe("active");
    expect(await joinIcebox(late, shareId, privateJoin)).toEqual(first);

    const expired = await freshActor();
    let unblock: () => void = () => {};
    let locked: () => void = () => {};
    const hold = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const blocker = testSql.begin(async (tx) => {
      await tx`select 1 from coldfeet.iceboxes where share_id = ${shareId} for no key update`;
      locked();
      await hold;
      await tx`update coldfeet.cooldowns set starts_at = now() - interval '301 seconds',
        deadline = now() - interval '1 second' where id = ${id}`;
    });
    await ready;
    const rejected = expect(
      joinIcebox(expired, shareId, privateJoin),
    ).rejects.toMatchObject({ code: "WINDOW_EXPIRED" });
    let waiting = false;
    try {
      for (let i = 0; i < 50 && !waiting; i++) {
        const [state] = await testSql`select exists (
          select 1 from pg_stat_activity where datname = current_database()
          and wait_event_type = 'Lock' and query ilike '%iceboxes%for no key update%'
        ) as waiting`;
        waiting = state.waiting;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
      }
    } finally {
      unblock();
      await blocker;
    }
    expect(waiting).toBe(true);
    await rejected;
    expect(await joinIcebox(late, shareId, privateJoin)).toEqual(first);
    await deleteTicket(creator, ticket);
    expect(await getTicket(late, first.id)).not.toBeNull();
    expect(await getIcebox(shareId)).toMatchObject({ participantCount: 2 });
    expect(
      await testSql`select kind from coldfeet.jobs where cooldown_id = ${id}`,
    ).toHaveLength(2);
  });

  it("settles one shared window, releases reasons once, then withdraws the full summary", async () => {
    const creator = await freshActor();
    const { shareId, ticket } = await sharedWindow(creator, true);
    const ids = [creator];
    for (let i = 0; i < 5; i++) {
      const actor = await freshActor();
      ids.push(actor);
      await joinIcebox(
        actor,
        shareId,
        i < 2
          ? {
              side: "buy",
              reason: "It's pumping.",
              note: "",
              shareReason: true,
            }
          : { ...privateJoin, monitoredAddress: null },
      );
    }
    expect(await getIcebox(shareId)).toMatchObject({
      participantCount: 6,
      reasonSummary: null,
      result: null,
    });
    const id = await backdate(ticket);
    const jobs = await claimExpiry();
    const job = jobs.find((candidate) => candidate.cooldown_id === id);
    if (!job) throw new Error("Missing group expiry job");
    const outcome = { observation: expiry(), code: null, retryable: false };
    expect(await finishExpiry(job, outcome)).toBe(true);
    expect(await finishExpiry(job, outcome)).toBe(false);
    expect(await getIcebox(shareId)).toMatchObject({
      participantCount: 6,
      reasonSummary: expect.arrayContaining([
        { reason: "It's pumping.", count: 3 },
        { reason: "It's tanking.", count: 3 },
      ]),
      result: { timing: "on_time", change: "5" },
    });
    expect((await getTicket(creator, ticket))?.state).toBe("ready");
    expect(await thawTicket(creator, ticket, "skip")).toMatchObject({
      state: "opened",
      result: { change: "5" },
    });
    await updateTicket(creator, ticket, { action: "withdrawReason" });
    expect(await getIcebox(shareId)).toMatchObject({
      participantCount: 6,
      reasonSummary: null,
    });
    expect(
      await testSql`select * from coldfeet.resolutions where cooldown_id = ${id}`,
    ).toHaveLength(1);
  });

  async function browserFor(actor: string) {
    const token = randomBytes(32).toString("base64url");
    await db().transaction((tx) => insertSession(tx, actor, token));
    browserCookies.set("coldfeet-local", token);
    const session = await readSession();
    if (!session) throw new Error("Missing browser session");
    return session;
  }

  function telegramFixture() {
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");
    vi.stubEnv(
      "TELEGRAM_BOT_TOKEN",
      "123456:TestOnly_NotARealTelegramToken_0000",
    );
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "ColdFeetFixtureBot");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "a".repeat(64));
    const bot = telegramBot();
    if (!bot) throw new Error("Missing test bot");
    return bot.api;
  }

  it("binds browser linking to the original session and confirmed DM sender, then rotates once", async () => {
    telegramFixture();
    const guest = await freshActor();
    const browser = await browserFor(guest);
    const challenge = await issueConnect(browser);
    const hash = hashCredential(challenge.secret);
    const telegram = "77000001";
    await expect(
      finalizeLink("connect", challenge.secret, browser, "link"),
    ).rejects.toMatchObject({ code: "BOT_CONFIRMATION_REQUIRED" });
    const id = await presentConnect(hash, telegram);
    if (!id) throw new Error("Missing Telegram challenge");
    expect(await presentConnect(hash, "77000002")).toBeNull();
    expect(await confirmConnect(id, "77000002")).toBe(false);
    expect(await confirmConnect(id, telegram)).toBe(true);
    const unrelated = await browserFor(await freshActor());
    await expect(
      finalizeLink("connect", challenge.secret, unrelated, "link"),
    ).rejects.toMatchObject({ code: "LINK_INVALID" });
    expect(
      await finalizeLink("connect", challenge.secret, browser, "link"),
    ).toEqual({ destination: "/record" });
    expect(await telegramActor(telegram)).toBe(guest);
    expect((await readSession())?.tokenHash).not.toBe(browser.tokenHash);
    expect(
      await testSql`select 1 from coldfeet.sessions where token_hash = ${browser.tokenHash}`,
    ).toHaveLength(0);
    await expect(
      finalizeLink("connect", challenge.secret, browser, "link"),
    ).rejects.toMatchObject({ code: "LINK_INVALID" });
  });

  it("requires an explicit account choice and preserves both histories through an authenticated merge", async () => {
    telegramFixture();
    const telegramUser = "77000003";
    const actor = await telegramActor(telegramUser);
    const guest = await freshActor();
    const browser = await browserFor(guest);
    const { shareId, ticket } = await sharedWindow(guest);
    const onTelegram = await joinIcebox(actor, shareId, privateJoin);
    vi.mocked(samplePools).mockResolvedValue(sample());
    const personal = await freezeTicket(actor, payload());
    const secret = new URL(
      await issueAccess(telegramUser, "/record"),
    ).hash.slice(1);
    expect(await accessOptions(secret, browser)).toEqual({
      unrelated: true,
      canLink: true,
    });
    await expect(
      finalizeLink("access", secret, browser, "open"),
    ).rejects.toMatchObject({ code: "CHOOSE_ACCOUNT" });
    await expect(
      finalizeLink("access", secret, browser, "link"),
    ).rejects.toMatchObject({ code: "ICEBOX_CONFLICT" });
    expect(await getTicket(guest, ticket)).not.toBeNull();
    expect(await getTicket(actor, onTelegram.id)).not.toBeNull();
    await deleteTicket(actor, onTelegram.id);
    expect(await finalizeLink("access", secret, browser, "link")).toEqual({
      destination: "/record",
    });
    expect((await readSession())?.actorId).toBe(actor);
    expect(await getTicket(actor, ticket)).not.toBeNull();
    expect(await getTicket(actor, personal.id)).not.toBeNull();
    expect(await getTicket(guest, ticket)).toBeNull();
    await expect(
      finalizeLink("access", secret, null, "open"),
    ).rejects.toMatchObject({ code: "LINK_INVALID" });
    const expired = new URL(
      await issueAccess(telegramUser, "/record"),
    ).hash.slice(1);
    await testSql`update coldfeet.link_challenges set expires_at = now() - interval '1 second' where secret_hash = ${hashCredential(expired)}`;
    await expect(accessOptions(expired, null)).rejects.toMatchObject({
      code: "LINK_INVALID",
    });
  });

  it("authenticates webhook work, deduplicates replay, and limits a DM credential to private chat", async () => {
    const api = telegramFixture();
    const send = vi.spyOn(api, "sendMessage").mockResolvedValue({
      message_id: 42,
      date: 1000,
      chat: { id: -42, type: "group", title: "Icebox fixture" },
      text: "Icebox",
    });
    vi.mocked(searchAssets).mockResolvedValue([
      { ...asset, preview: expiry() },
    ]);
    vi.mocked(samplePools).mockResolvedValue(sample());
    const sender = { id: 77000004, first_name: "Test member", is_bot: false };
    const group = { id: -42, type: "group", title: "Icebox fixture" };
    const dm = { id: sender.id, type: "private", first_name: "Test member" };
    const post = (body: unknown, secret = "a".repeat(64)) =>
      telegramWebhook(
        new Request("http://localhost:3000/api/telegram/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-telegram-bot-api-secret-token": secret,
          },
          body: JSON.stringify(body),
        }),
      );
    const command = (
      id: number,
      chat: typeof group | typeof dm,
      text: string,
    ) => ({
      update_id: id,
      message: {
        message_id: id,
        date: 1000,
        chat,
        from: sender,
        text,
        entities: [
          { type: "bot_command", offset: 0, length: text.split(" ")[0].length },
        ],
      },
    });
    try {
      expect((await post(null, "not the secret")).status).toBe(404);
      expect((await post(command(8001, group, "/cool SOL 5m"))).status).toBe(
        200,
      );
      expect((await post(command(8001, group, "/cool SOL 5m"))).status).toBe(
        200,
      );
      expect(await runTelegramWorker()).toEqual({ updates: 1, cards: 1 });
      expect(await runTelegramWorker()).toEqual({ updates: 0, cards: 0 });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]?.[1]).toContain("0 joined");
      expect(send.mock.calls[0]?.[1]).toContain("CoinGecko API");
      const markup = send.mock.calls[0]?.[2]?.reply_markup;
      const [[join, view]] =
        markup && "inline_keyboard" in markup ? markup.inline_keyboard : [[]];
      expect(join).toHaveProperty(
        "callback_data",
        expect.stringMatching(/^join:/),
      );
      expect(view).toHaveProperty(
        "url",
        expect.stringMatching(/\/iceboxes\/[\da-f-]+$/),
      );
      expect(JSON.stringify([join, view])).not.toContain("/telegram/access");
      const [card] =
        await testSql`select cooldown_id from coldfeet.telegram_cards where chat_id = '-42'`;
      expect(
        await testSql`select * from coldfeet.telegram_cards where chat_id = '-42'`,
      ).toHaveLength(1);
      expect(
        await testSql`select kind from coldfeet.jobs where cooldown_id = ${card.cooldown_id}`,
      ).toHaveLength(2);
      await post(command(8002, group, "/record"));
      await post(command(8003, dm, "/cool SOL 15m"));
      expect(await runTelegramWorker()).toEqual({ updates: 1, cards: 0 });
      expect(send).toHaveBeenCalledTimes(2);
      const [recipient, , options] = send.mock.calls[1];
      expect(recipient).toBe(String(sender.id));
      expect(options?.protect_content).toBe(true);
      const keyboard = options?.reply_markup;
      const button =
        keyboard && "inline_keyboard" in keyboard
          ? keyboard.inline_keyboard[0]?.[0]
          : undefined;
      expect(button).toHaveProperty(
        "url",
        expect.stringMatching(/\/telegram\/access#[\w-]{43}$/),
      );
    } finally {
      send.mockRestore();
    }
  });

  it("binds ambiguous token selection to the command sender and chat across callback replays", async () => {
    const api = telegramFixture();
    const chat = {
      id: -46,
      type: "group" as const,
      title: "Selection fixture",
    };
    const sender = { id: 77000006, first_name: "Prompt author", is_bot: false };
    const send = vi.spyOn(api, "sendMessage").mockResolvedValue({
      message_id: 46,
      date: 1000,
      chat,
      text: "Selection",
    });
    const answer = vi.spyOn(api, "answerCallbackQuery").mockResolvedValue(true);
    vi.mocked(searchAssets).mockResolvedValue([
      { ...asset, preview: expiry() },
      { ...asset, name: "Same ticker", mint: quote, preview: expiry() },
    ]);
    vi.mocked(samplePools).mockResolvedValue(sample());
    const post = (body: unknown) =>
      telegramWebhook(
        new Request("http://localhost:3000/api/telegram/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-telegram-bot-api-secret-token": "a".repeat(64),
          },
          body: JSON.stringify(body),
        }),
      );
    try {
      const command = "/cool@ColdFeetFixtureBot";
      await post({
        update_id: 8100,
        message: {
          message_id: 451,
          date: 1000,
          chat,
          from: sender,
          text: command + " SOL 5m",
          entities: [
            { type: "bot_command", offset: 0, length: command.length },
          ],
        },
      });
      expect(await runTelegramWorker()).toEqual({ updates: 1, cards: 0 });
      expect(send).toHaveBeenCalledTimes(1);
      const markup = send.mock.calls[0]?.[2]?.reply_markup;
      const button =
        markup && "inline_keyboard" in markup
          ? markup.inline_keyboard[0]?.[0]
          : undefined;
      if (!button || !("callback_data" in button))
        throw new Error("Missing token choice");
      const data = button.callback_data;
      const callback = (
        updateId: number,
        callbackId: string,
        senderId: number,
        groupId = chat.id,
      ) =>
        post({
          update_id: updateId,
          callback_query: {
            id: callbackId,
            data,
            chat_instance: "fixture",
            from: { ...sender, id: senderId },
            message: {
              message_id: 46,
              date: 1000,
              chat: { ...chat, id: groupId },
              from: { id: 123456, first_name: "ColdFeet", is_bot: true },
            },
          },
        });
      await callback(8101, "wrong-user", sender.id + 1);
      await callback(8102, "wrong-chat", sender.id, chat.id - 1);
      expect(await runTelegramWorker()).toEqual({ updates: 2, cards: 0 });
      expect(
        await testSql`select * from coldfeet.telegram_cards where chat_id = '-46'`,
      ).toHaveLength(0);
      await callback(8103, "select-once", sender.id);
      await callback(8104, "select-once", sender.id);
      expect(await runTelegramWorker()).toEqual({ updates: 1, cards: 1 });
      await callback(8105, "click-again", sender.id);
      expect(await runTelegramWorker()).toEqual({ updates: 1, cards: 0 });
      expect(answer).toHaveBeenCalledTimes(5);
      expect(send).toHaveBeenCalledTimes(2);
      expect(
        await testSql`select * from coldfeet.telegram_cards where chat_id = '-46'`,
      ).toHaveLength(1);
    } finally {
      answer.mockRestore();
      send.mockRestore();
    }
  });

  it("recovers the outbox without repeating an interrupted initial group send", async () => {
    const api = telegramFixture();
    vi.mocked(samplePools).mockResolvedValue(sample());
    const shared = await createGroupIcebox(
      await freshActor(),
      randomUUID(),
      asset,
      300,
      "-47",
      undefined,
    );
    const [leased] = await claimTelegramCards();
    expect(leased.shareId).toBe(shared.shareId);
    await testSql`update coldfeet.telegram_cards set lease_until = now() - interval '1 second' where cooldown_id = ${leased.cooldownId}`;
    expect(await claimTelegramCards()).toEqual([]);
    const [state] =
      await testSql`select state::text from coldfeet.telegram_cards where cooldown_id = ${leased.cooldownId}`;
    expect(state.state).toBe("uncertain");
    const send = vi.spyOn(api, "sendMessage");
    try {
      await deliverCard(api, leased);
      expect(send).not.toHaveBeenCalled();
      expect(await getIcebox(shared.shareId)).not.toBeNull();
    } finally {
      send.mockRestore();
    }
  });

  it("suppresses stale card edits, waits on 429, and keeps the web ticket when a message is missing", async () => {
    const api = telegramFixture();
    const edit = vi.spyOn(api, "editMessageText");
    try {
      vi.mocked(samplePools).mockResolvedValue(sample());
      const { shareId } = await createGroupIcebox(
        await freshActor(),
        randomUUID(),
        asset,
        300,
        "-43",
        undefined,
      );
      const [card] =
        await testSql`select cooldown_id from coldfeet.iceboxes where share_id = ${shareId}`;
      await testSql`update coldfeet.telegram_cards set state = 'sent', message_id = 52,
        rendered_version = 1, desired_version = 2 where cooldown_id = ${card.cooldown_id}`;
      const [stale] = await claimTelegramCards();
      await testSql`update coldfeet.telegram_cards set desired_version = 3 where cooldown_id = ${card.cooldown_id}`;
      await deliverCard(api, stale);
      expect(edit).not.toHaveBeenCalled();
      edit.mockRejectedValueOnce(
        new GrammyError(
          "retry",
          {
            ok: false,
            error_code: 429,
            description: "Too Many Requests",
            parameters: { retry_after: 30 },
          },
          "editMessageText",
          {},
        ),
      );
      const [flooded] = await claimTelegramCards();
      await deliverCard(api, flooded);
      const [wait] =
        await testSql`select state::text, extract(epoch from run_at - now())::int as wait
        from coldfeet.telegram_cards where cooldown_id = ${card.cooldown_id}`;
      expect(wait).toEqual({ state: "sent", wait: 30 });
      expect(await claimTelegramCards()).toEqual([]);
      await testSql`update coldfeet.telegram_cards set run_at = now() where cooldown_id = ${card.cooldown_id}`;
      edit.mockRejectedValueOnce(
        new GrammyError(
          "missing",
          {
            ok: false,
            error_code: 400,
            description: "message to edit not found",
          },
          "editMessageText",
          {},
        ),
      );
      const [gone] = await claimTelegramCards();
      await deliverCard(api, gone);
      const [stored] =
        await testSql`select state::text from coldfeet.telegram_cards where cooldown_id = ${card.cooldown_id}`;
      expect(stored.state).toBe("unavailable");
      expect(await getIcebox(shareId)).not.toBeNull();
    } finally {
      edit.mockRestore();
    }
  });

  it("authorizes publications live and orders every opted-in pilot outcome", async () => {
    vi.stubEnv("COINGECKO_SHARING_ENABLED", "true");
    const fields = {
      note: false,
      amount: false,
      address: false,
      signature: false,
    };
    const consent = { fields, blindConsent: true, revision: null };
    try {
      const [pilotOwner] = await db().insert(actors).values({}).returning();
      const create = async (failed: boolean) => {
        vi.mocked(samplePools).mockResolvedValueOnce(sample());
        const { id } = await freezeTicket(pilotOwner.id, {
          ...payload(),
          amount: "412.73",
          monitoredAddress: address.parse(quote),
        });
        await expect(
          publishTicket(pilotOwner.id, id, consent),
        ).rejects.toMatchObject({ status: 409 });
        const window = await backdate(id);
        await testSql`insert into coldfeet.resolutions (cooldown_id, timing, change) values
          (${window}, ${failed ? "failed" : "late"}, ${failed ? null : "-5"})`;
        await testSql`update coldfeet.jobs set state = 'complete' where cooldown_id = ${window}`;
        await expect(
          publishTicket(pilotOwner.id, id, consent),
        ).rejects.toMatchObject({ status: 409 });
        await thawTicket(pilotOwner.id, id, "skip");
        await updateTicket(pilotOwner.id, id, {
          action: "final",
          value: "proceed",
        });
        return id;
      };
      const first = await create(false);
      const second = await create(true);
      const excluded = await create(false);
      vi.stubEnv(
        "BLIND_THAW_PILOT_TICKETS",
        [second, first, excluded].join(","),
      );
      expect(await nextBlindTicket(0)).toBeNull();
      await expect(
        publishTicket(stranger, first, consent),
      ).rejects.toMatchObject({ status: 404 });
      const { settings: later, revision: laterRevision } = await publishTicket(
        pilotOwner.id,
        first,
        consent,
      );
      const { settings: earlier, revision: earlierRevision } =
        await publishTicket(pilotOwner.id, second, consent);
      const { settings: onlyOpen } = await publishTicket(
        pilotOwner.id,
        excluded,
        {
          ...consent,
          blindConsent: false,
        },
      );
      if (!later || !earlier || !onlyOpen)
        throw new Error("Missing publication");
      expect(await publishTicket(pilotOwner.id, first, consent)).toEqual({
        settings: later,
        revision: laterRevision,
      });
      expect((await publicationSettings(stranger, first)).settings).toBeNull();
      expect(await publishedTicket(onlyOpen.slug, true)).toBeNull();

      const hidden = await nextBlindTicket(0);
      expect(hidden).toMatchObject({
        slug: earlier.slug,
        next: 1,
        ticket: { disclosed: {} },
      });
      for (const key of [
        "result",
        "chart",
        "final",
        "evidence",
        "id",
        "actorId",
        "endedEarlyAt",
      ]) {
        expect(hidden?.ticket).not.toHaveProperty(key);
      }
      expect(await publishedTicket(earlier.slug, true)).toMatchObject({
        result: { timing: "failed", change: null },
        final: "proceed",
      });
      expect(await nextBlindTicket(1)).toMatchObject({
        slug: later.slug,
        next: 2,
      });

      const signature = historical[0].rpc.transaction.signatures[0];
      await testSql`insert into coldfeet.evidence_checks
        (participation_id, sequence, address, side, starts_at, ends_at, outcome, effective_outcome, scan)
        values (${first}, 1, ${quote}, 'buy', now() - interval '5 minutes', now(), 'found', 'found',
          ${testSql.json({ matches: [{ signature }] })})`;
      expect(await publishedTicket(later.slug)).toMatchObject({
        disclosed: {},
        result: { change: "-5" },
      });
      expect((await publishedTicket(later.slug))?.disclosed).toEqual({});
      const changed = await publishTicket(pilotOwner.id, first, {
        ...consent,
        fields: { ...fields, note: true, address: true, signature: true },
        revision: laterRevision,
      });
      expect(changed.settings?.slug).toBe(later.slug);
      expect((await publishedTicket(later.slug))?.disclosed).toEqual({
        note: "Keep this private.",
        address: quote,
        signature,
      });
      expect((await nextBlindTicket(1))?.ticket.disclosed).toEqual({
        note: "Keep this private.",
      });

      await expect(
        withdrawTicket(stranger, first, changed.revision),
      ).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        withdrawTicket(pilotOwner.id, first, laterRevision),
      ).rejects.toMatchObject({
        code: "PUBLICATION_CHANGED",
      });
      const redactedAgain = await publishTicket(pilotOwner.id, first, {
        ...consent,
        revision: changed.revision,
      });
      await expect(
        publishTicket(pilotOwner.id, first, {
          ...consent,
          fields: { ...fields, note: true },
          revision: laterRevision,
        }),
      ).rejects.toMatchObject({ code: "PUBLICATION_CHANGED" });
      expect((await publishedTicket(later.slug))?.disclosed).toEqual({});
      const withdrawn = await withdrawTicket(
        pilotOwner.id,
        first,
        redactedAgain.revision,
      );
      expect(
        await withdrawTicket(pilotOwner.id, first, redactedAgain.revision),
      ).toEqual(withdrawn);
      expect(withdrawn.settings).toBeNull();
      await expect(
        publishTicket(pilotOwner.id, first, {
          ...consent,
          revision: changed.revision,
        }),
      ).rejects.toMatchObject({
        code: "PUBLICATION_CHANGED",
      });
      await expect(
        publishTicket(pilotOwner.id, first, consent),
      ).rejects.toMatchObject({
        code: "PUBLICATION_CHANGED",
      });
      expect(await publishedTicket(later.slug)).toBeNull();
      expect(await publishedTicket(later.slug, true)).toBeNull();
      expect(await nextBlindTicket(1)).toMatchObject({
        slug: earlier.slug,
        next: null,
      });
      const { settings: republished } = await publishTicket(
        pilotOwner.id,
        first,
        {
          ...consent,
          revision: withdrawn.revision,
        },
      );
      if (!republished) throw new Error("Missing republication");
      expect(republished.slug).not.toBe(later.slug);
      await expect(
        withdrawTicket(pilotOwner.id, first, changed.revision),
      ).rejects.toMatchObject({
        code: "PUBLICATION_CHANGED",
      });
      expect(await publishedTicket(later.slug)).toBeNull();
      await deleteTicket(pilotOwner.id, first);
      expect(await publishedTicket(republished.slug)).toBeNull();
      await withdrawTicket(pilotOwner.id, second, earlierRevision);
      expect(await nextBlindTicket(0)).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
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
