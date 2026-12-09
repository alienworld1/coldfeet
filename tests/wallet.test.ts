import { describe, expect, it, vi } from "vitest";
import { MarketError } from "@/server/coingecko";
import { WRAPPED_SOL } from "@/server/market-facts";
import {
  attributeSwap,
  timeInWindow,
  type WalletWindow,
} from "@/server/wallet-attribution";
import { reconcileWalletCheck } from "@/server/wallet-evidence";
import {
  advanceWalletScan,
  collectPage,
  emptyWalletScan,
  walletQuery,
} from "@/server/wallet-scan";
import historical from "./fixtures/solana-swaps.json";
import nonSwaps from "./fixtures/solana-non-swaps.json";

function example(
  index = 0,
  side: WalletWindow["side"] = "buy",
  mint = WRAPPED_SOL,
) {
  const fixture = historical[index];
  const blockMs = fixture.rpc.blockTime * 1000;
  const window = {
    address: fixture.address,
    side,
    mint,
    startsAt: new Date(blockMs - 1_400).toISOString(),
    endsAt: new Date(blockMs + 1_750).toISOString(),
  };
  const progress = emptyWalletScan();
  collectPage(
    progress,
    { data: fixture.index, meta: { next_cursor: null } },
    window,
  );
  return {
    progress,
    window,
    tx: fixture.rpc,
    route: progress.routes[0],
    blockMs,
    rows: fixture.index,
  };
}

it("attributes public finalized Jupiter transactions", () => {
  const results = historical.map((_entry, index) => {
    const test = example(index, index === 0 ? "buy" : "sell");
    return attributeSwap(test.tx, test.route, test.window);
  });
  expect(results.map((r) => r.kind)).toEqual([
    "match",
    "match",
    "match",
    "match",
    "uncertain",
  ]);
});

describe("wallet attribution", () => {
  it("ignores a route leg and the opposite swap side", () => {
    const { rows } = example();
    const bridge = rows[0].attributes.from_token_address;
    for (const mint of [bridge, WRAPPED_SOL]) {
      const { tx, route, window } = example(0, "sell", mint);
      expect(attributeSwap(tx, route, window).kind).toBe("excluded");
    }
  });

  it("corroborates timestamps and treats overlapping seconds as uncertain", () => {
    const { tx, route, window, blockMs } = example();
    const at = (ms: number) => new Date(ms).toISOString();
    expect(
      attributeSwap(tx, route, { ...window, startsAt: at(blockMs) }).kind,
    ).toBe("match");
    expect(
      attributeSwap(tx, route, { ...window, endsAt: at(blockMs) }).kind,
    ).toBe("excluded");
    expect(
      attributeSwap(tx, route, { ...window, endsAt: at(blockMs + 1) }).kind,
    ).toBe("time");
    expect(
      attributeSwap(tx, route, { ...window, startsAt: at(blockMs + 1) }).kind,
    ).toBe("time");
    expect(
      attributeSwap(tx, route, { ...window, startsAt: at(blockMs + 1000) })
        .kind,
    ).toBe("excluded");
    expect(
      timeInWindow(blockMs, {
        ...window,
        startsAt: at(blockMs + 1),
        endsAt: at(blockMs + 1),
      }),
    ).toBe("outside");
    expect(
      attributeSwap({ ...tx, blockTime: tx.blockTime + 1 }, route, window).kind,
    ).toBe("time");
    expect(attributeSwap({ ...tx, blockTime: null }, route, window).kind).toBe(
      "time",
    );
    expect(
      attributeSwap(
        tx,
        {
          ...route,
          legs: route.legs.map((leg) => ({ ...leg, blockAt: null })),
        },
        window,
      ).kind,
    ).toBe("match");
  });

  it("handles failed, unknown ownership, wrap-only, transfer-only and unsupported instructions", () => {
    const { tx, route, window } = example();
    expect(
      attributeSwap(
        {
          ...tx,
          meta: { ...tx.meta, err: { InstructionError: [1, "Custom"] } },
        },
        route,
        window,
      ).kind,
    ).toBe("excluded");
    expect(
      attributeSwap(
        { ...tx, meta: { ...tx.meta, preTokenBalances: undefined } },
        route,
        window,
      ).kind,
    ).toBe("uncertain");
    const changedOwner = structuredClone(tx);
    changedOwner.transaction.message.accountKeys.forEach((key) => {
      if (key.pubkey === window.address) key.signer = false;
    });
    expect(attributeSwap(changedOwner, route, window).kind).toBe("uncertain");

    const withInstructions = (
      instructions: readonly {
        programId: string;
        data?: string;
        parsed?: { type: string; info: Record<string, unknown> };
      }[],
    ) => ({
      ...tx,
      transaction: {
        ...tx.transaction,
        message: { ...tx.transaction.message, instructions },
      },
    });
    const setup = tx.transaction.message.instructions.filter(
      (instruction) => !instruction.programId.startsWith("JUP6"),
    );
    expect(attributeSwap(withInstructions(setup), route, window).kind).toBe(
      "excluded",
    );
    const transfers = setup.filter(
      (instruction) => instruction.parsed?.type === "transfer",
    );
    expect(attributeSwap(withInstructions(transfers), route, window).kind).toBe(
      "excluded",
    );
    const unknownInstruction = tx.transaction.message.instructions.map(
      (instruction) =>
        instruction.programId.startsWith("JUP6")
          ? { ...instruction, data: "111111111111" }
          : instruction,
    );
    expect(
      attributeSwap(withInstructions(unknownInstruction), route, window).kind,
    ).toBe("uncertain");
  });

  it("does not confirm a public transfer or a protocol deposit that wraps native SOL", () => {
    const candidate = example().route;
    for (const [tx, expected] of [
      [nonSwaps.transfer, "excluded"],
      [nonSwaps.wrappedDeposit, "uncertain"],
    ] as const) {
      const key = tx.transaction.message.accountKeys.find(
        (entry) => entry.signer,
      );
      if (!key) throw new Error("Fixture has no signer");
      const block = tx.blockTime * 1000;
      const scope = {
        address: key.pubkey,
        mint: WRAPPED_SOL,
        side: "sell" as const,
        startsAt: new Date(block - 1000).toISOString(),
        endsAt: new Date(block + 1000).toISOString(),
      };
      // Simulate an index row that incorrectly advertises this signature as a swap.
      const route = {
        signature: tx.transaction.signatures[0],
        legs: candidate.legs.map((leg) => ({
          ...leg,
          address: key.pubkey,
          blockAt: new Date(block).toISOString(),
        })),
      };
      expect(attributeSwap(tx, route, scope).kind).toBe(expected);
    }
  });

  it("rejects recognized routes when the declared destination does not receive the swap", () => {
    const { tx, route, window, rows } = example();
    const routed = structuredClone(tx);
    const ix = routed.transaction.message.instructions.find((instruction) =>
      instruction.programId.startsWith("JUP6"),
    );
    if (!ix || !("accounts" in ix) || !ix.accounts)
      throw new Error("Fixture has no declared endpoints");
    ix.accounts[3] = rows[0].attributes.from_token_address;
    expect(attributeSwap(routed, route, window).kind).toBe("uncertain");
  });

  it("requires the native payout to return to the monitored address", () => {
    const { tx, route, window } = example();
    const moved = structuredClone(tx);
    const close = moved.transaction.message.instructions.find(
      (ix) => ix.parsed?.type === "closeAccount",
    );
    if (!close?.parsed?.info.destination)
      throw new Error("Fixture has no native SOL close");
    close.parsed.info.destination = "11111111111111111111111111111111";
    expect(attributeSwap(moved, route, window).kind).toBe("uncertain");
  });
});

function page(data: unknown[], next_cursor: string | null) {
  return {
    payload: { data, meta: { next_cursor } },
    fetchFacts: {
      requestedAt: "2026-12-09T16:45:00Z",
      fetchedAt: "2026-12-09T16:45:01Z",
      cacheControl: null,
      cacheAgeSeconds: null,
    },
  };
}

describe("wallet scan control", () => {
  it("uses a fixed expanded range, carries legs over pages and deduplicates repeated rows", async () => {
    const { window, rows, tx } = example();
    const progress = emptyWalletScan();
    const provider = {
      page: vi
        .fn()
        .mockResolvedValueOnce(page(rows.slice(0, 1), "opaque+/=="))
        .mockResolvedValueOnce(page(rows, null)),
      transaction: vi.fn().mockResolvedValue(tx),
    };
    expect(
      await advanceWalletScan(progress, window, Infinity, provider),
    ).toEqual({ done: true });
    expect(provider.page.mock.calls[1][1].toString()).toBe(
      walletQuery(window, "opaque+/==").toString(),
    );
    expect(walletQuery(window).get("include_anomalous")).toBe("true");
    expect(walletQuery(window).has("token")).toBe(false);
    expect(provider.transaction).toHaveBeenCalledTimes(1);
    expect(progress.routes[0].legs).toHaveLength(rows.length);
    expect(progress.scan).toMatchObject({
      pages: 2,
      reachedEnd: true,
      transactionsChecked: 1,
    });
    expect(reconcileWalletCheck(progress.scan, []).outcome).toBe("found");
  });

  it("keeps a confirmed trade when another page repeats its cursor", async () => {
    const { window, rows, tx } = example();
    const progress = emptyWalletScan();
    const provider = {
      page: vi.fn().mockResolvedValue(page(rows, "repeat")),
      transaction: vi.fn().mockResolvedValue(tx),
    };
    expect(
      await advanceWalletScan(progress, window, Infinity, provider),
    ).toEqual({ done: true });
    expect(progress.scan).toMatchObject({
      pages: 2,
      reachedEnd: false,
      issues: ["index_cursor"],
    });
    expect(reconcileWalletCheck(progress.scan, []).outcome).toBe("found");
  });

  it("does not establish absence after page or candidate caps, malformed pages or stale cursors", () => {
    const { window, rows } = example();
    const capped = emptyWalletScan();
    for (let i = 0; i < 5; i++)
      collectPage(capped, page([], String(i)).payload, window);
    expect(capped.scan).toMatchObject({
      reachedEnd: false,
      pages: 5,
      issues: ["page_limit"],
    });
    expect(reconcileWalletCheck(capped.scan, []).outcome).toBe("inconclusive");

    const many = Array.from({ length: 11 }, (_, i) => {
      const row = structuredClone(rows[0]);
      row.attributes.tx_hash = "1".repeat(63) + "23456789ABC"[i];
      return row;
    });
    const hitLimit = emptyWalletScan();
    collectPage(hitLimit, page(many, null).payload, window);
    expect(hitLimit.routes).toHaveLength(10);
    expect(hitLimit.scan).toMatchObject({
      candidates: 11,
      issues: ["candidate_limit"],
    });

    const malformed = emptyWalletScan();
    collectPage(malformed, { data: [] }, window);
    expect(reconcileWalletCheck(malformed.scan, []).outcome).toBe(
      "inconclusive",
    );
  });

  it("honors a 429 Retry-After across invocations and stops retrying timeouts", async () => {
    const { window, rows } = example();
    const progress = emptyWalletScan();
    const provider = {
      page: vi
        .fn()
        .mockRejectedValueOnce(new MarketError("budget", 42_000))
        .mockResolvedValue(page(rows, null)),
      transaction: vi.fn().mockRejectedValue(new MarketError("timeout")),
    };
    expect(
      await advanceWalletScan(progress, window, Infinity, provider),
    ).toEqual({ done: false, delayMs: 42000 });
    expect(
      await advanceWalletScan(progress, window, Infinity, provider),
    ).toEqual({ done: false, delayMs: 10000 });
    expect(
      await advanceWalletScan(progress, window, Infinity, provider),
    ).toEqual({ done: false, delayMs: 30000 });
    expect(
      await advanceWalletScan(progress, window, Infinity, provider),
    ).toEqual({ done: true });
    expect(provider.page).toHaveBeenCalledTimes(2);
    expect(provider.transaction).toHaveBeenCalledTimes(3);
    expect(progress.scan.issues).toEqual(["rpc_unavailable"]);
    expect(reconcileWalletCheck(progress.scan, []).outcome).toBe(
      "inconclusive",
    );
  });

  it("distinguishes delayed indexing, failed rechecks, and contradictory complete checks", async () => {
    const { window, rows, tx } = example();
    const initial = emptyWalletScan();
    await advanceWalletScan(initial, window, Infinity, {
      page: vi.fn().mockResolvedValue(page([], null)),
      transaction: vi.fn(),
    });
    const first = {
      scan: initial.scan,
      ...reconcileWalletCheck(initial.scan, []),
    };
    expect(first.outcome).toBe("none_found");
    const delayed = emptyWalletScan();
    await advanceWalletScan(delayed, window, Infinity, {
      page: vi.fn().mockResolvedValue(page(rows, null)),
      transaction: vi.fn().mockResolvedValue(tx),
    });
    const second = {
      scan: delayed.scan,
      ...reconcileWalletCheck(delayed.scan, [first]),
    };
    expect(second).toMatchObject({
      effectiveOutcome: "found",
      correction: "found_on_recheck",
    });
    const failed = emptyWalletScan();
    await advanceWalletScan(failed, window, Infinity, {
      page: vi.fn().mockRejectedValue(new MarketError("unauthorized")),
      transaction: vi.fn(),
    });
    expect(reconcileWalletCheck(failed.scan, [first, second])).toMatchObject({
      outcome: "inconclusive",
      effectiveOutcome: "found",
    });
    expect(reconcileWalletCheck(initial.scan, [first, second])).toMatchObject({
      outcome: "none_found",
      effectiveOutcome: "inconclusive",
      correction: "index_changed",
    });
  });
});
