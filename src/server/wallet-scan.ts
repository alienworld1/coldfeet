import "server-only";
import {
  createSolanaRpcFromTransport,
  isSignature,
  isSolanaError,
  signature,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_NODE_UNHEALTHY,
} from "@solana/kit";
import { z } from "zod";
import type { EvidenceIssue, EvidenceScan } from "@/lib/wallet-evidence";
import { MarketError, retryAfter, sampleWalletPage } from "./coingecko";
import { address } from "./market-facts";
import { takeRate } from "./rate-limit";
import {
  attributeSwap,
  type IndexedRoute,
  type WalletWindow,
} from "./wallet-attribution";

const pageLimit = 5;
const pageSize = 100;
const transactionLimit = 10;

const pageEnvelope = z.object({
  data: z.array(z.unknown()).max(pageSize),
  meta: z.object({ next_cursor: z.string().min(1).max(2048).nullable() }),
});
const row = z.object({
  type: z.literal("trade"),
  attributes: z.object({
    tx_hash: z.string().refine(isSignature),
    tx_from_address: address.nullish(),
    block_timestamp: z.string().max(40).nullish(),
    from_token_address: address,
    to_token_address: address,
    from_token_amount: z
      .string()
      .max(80)
      .regex(/^\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/)
      .nullish(),
    to_token_amount: z
      .string()
      .max(80)
      .regex(/^\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/)
      .nullish(),
    is_anomalous: z.boolean().nullish(),
  }),
});

export type WalletScanProgress = {
  scan: EvidenceScan;
  cursors: string[];
  routes: IndexedRoute[];
  indexingDone: boolean;
  retries: number;
  rpcOffset: number;
};

export function emptyWalletScan(): WalletScanProgress {
  return {
    cursors: [],
    routes: [],
    indexingDone: false,
    retries: 0,
    rpcOffset: 0,
    scan: {
      firstQueriedAt: null,
      pages: 0,
      reachedEnd: false,
      candidates: 0,
      candidateSignatures: [],
      transactionsChecked: 0,
      issues: [],
      matches: [],
    },
  };
}

export function walletQuery(window: WalletWindow, cursor?: string) {
  const params = new URLSearchParams({
    from: String(Math.floor(Date.parse(window.startsAt) / 1000) - 1),
    to: String(Math.ceil(Date.parse(window.endsAt) / 1000) + 1),
    include_anomalous: "true",
    per_page: String(pageSize),
  });
  if (cursor) params.set("cursor", cursor);
  return params;
}

function issue(scan: EvidenceScan, kind: EvidenceIssue) {
  if (!scan.issues.includes(kind)) scan.issues.push(kind);
}

// Use a fixed historical mainnet endpoint and reject redirects. Parsed token amounts
// are strings. Preserve integer literals when unrelated lamport balances exceed JS precision.
const rpc = createSolanaRpcFromTransport(async ({ payload, signal }) => {
  const response = await fetch("https://api.mainnet-beta.solana.com", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (response.status === 429 || response.status >= 500) {
    throw new MarketError(
      "upstream",
      retryAfter(response.headers.get("retry-after")),
    );
  }
  if (!response.ok) throw new MarketError("contract");
  return JSON.parse(
    await response.text(),
    (_key: string, value: unknown, context?: { source?: string }) =>
      typeof value === "number" &&
      !Number.isSafeInteger(value) &&
      context?.source &&
      /^\d+$/.test(context.source)
        ? BigInt(context.source)
        : value,
  );
});

async function finalized(signatureValue: string) {
  if (!(await takeRate("solana", "wallet", 20)))
    throw new MarketError("budget", 60_000);
  try {
    return await rpc
      .getTransaction(signature(signatureValue), {
        commitment: "finalized",
        maxSupportedTransactionVersion: 1,
        encoding: "jsonParsed",
      })
      .send({ abortSignal: AbortSignal.timeout(8000) });
  } catch (error) {
    if (error instanceof MarketError) throw error;
    if (
      error instanceof TypeError ||
      (error instanceof DOMException && error.name === "TimeoutError") ||
      isSolanaError(error, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_NODE_UNHEALTHY)
    ) {
      throw new MarketError("upstream");
    }
    throw new MarketError("contract");
  }
}

export function collectPage(
  progress: WalletScanProgress,
  payload: unknown,
  window: WalletWindow,
) {
  const parsed = pageEnvelope.safeParse(payload);
  if (!parsed.success) {
    issue(progress.scan, "index_contract");
    progress.indexingDone = true;
    selectCandidates(progress, window);
    return;
  }
  progress.scan.pages++;
  // Retain all indexed legs of selected signatures, including legs on earlier pages.
  // These rows remain private and are discarded when the job completes.
  for (const entry of parsed.data.data) {
    const trade = row.safeParse(entry);
    if (!trade.success) {
      issue(progress.scan, "index_contract");
      continue;
    }
    const a = trade.data.attributes;
    const blockAt =
      a.block_timestamp && Number.isFinite(Date.parse(a.block_timestamp))
        ? a.block_timestamp
        : null;
    const leg = {
      from: a.from_token_address,
      to: a.to_token_address,
      blockAt,
      address: a.tx_from_address ?? null,
      fromAmount: a.from_token_amount ?? null,
      toAmount: a.to_token_amount ?? null,
      anomalous: a.is_anomalous ?? null,
    };
    let route = progress.routes.find(
      (candidate) => candidate.signature === a.tx_hash,
    );
    if (!route) {
      route = { signature: a.tx_hash, legs: [] };
      progress.routes.push(route);
    }
    if (
      !route.legs.some(
        (prior) =>
          prior.from === leg.from &&
          prior.to === leg.to &&
          prior.blockAt === leg.blockAt &&
          prior.address === leg.address &&
          prior.fromAmount === leg.fromAmount &&
          prior.toAmount === leg.toAmount &&
          prior.anomalous === leg.anomalous,
      )
    )
      route.legs.push(leg);
  }
  const cursor = parsed.data.meta.next_cursor;
  if (cursor === null) {
    progress.scan.reachedEnd = true;
    progress.indexingDone = true;
  } else if (progress.cursors.includes(cursor)) {
    issue(progress.scan, "index_cursor");
    progress.indexingDone = true;
  } else if (progress.scan.pages === pageLimit) {
    issue(progress.scan, "page_limit");
    progress.indexingDone = true;
  } else {
    progress.cursors.push(cursor);
  }
  if (progress.indexingDone) selectCandidates(progress, window);
}

function selectCandidates(progress: WalletScanProgress, window: WalletWindow) {
  const candidates = progress.routes.filter((route) =>
    route.legs.some(
      (leg) => leg.from === window.mint || leg.to === window.mint,
    ),
  );
  progress.scan.candidates = candidates.length;
  if (candidates.length > transactionLimit)
    issue(progress.scan, "candidate_limit");
  progress.routes = candidates.slice(0, transactionLimit);
  progress.scan.candidateSignatures = progress.routes.map(
    (route) => route.signature,
  );
  progress.cursors = [];
}

type ScanStep = { done: true } | { done: false; delayMs: number };
export async function advanceWalletScan(
  progress: WalletScanProgress,
  window: WalletWindow,
  stopAt: number,
  provider = { page: sampleWalletPage, transaction: finalized },
): Promise<ScanStep> {
  if (Date.parse(window.startsAt) >= Date.parse(window.endsAt)) {
    return { done: true };
  }

  while (Date.now() < stopAt) {
    const readingPage = !progress.indexingDone;
    if (!readingPage && progress.rpcOffset >= progress.routes.length)
      return { done: true };
    const candidate = progress.routes[progress.rpcOffset];
    try {
      if (readingPage) {
        const result = await provider.page(
          window.address,
          walletQuery(window, progress.cursors.at(-1)),
        );
        progress.scan.firstQueriedAt ??= result.fetchFacts.requestedAt;
        collectPage(progress, result.payload, window);
      } else {
        const tx = await provider.transaction(candidate.signature);
        if (!tx) throw new MarketError("upstream");
        progress.scan.transactionsChecked++;
        const result = attributeSwap(tx, candidate, window);
        if (result.kind === "match") progress.scan.matches.push(result.match);
        if (result.kind === "uncertain") issue(progress.scan, "attribution");
        if (result.kind === "time") issue(progress.scan, "time");
        progress.rpcOffset++;
      }
      progress.retries = 0;
    } catch (error) {
      if (!(error instanceof MarketError)) throw error;
      const delayMs = Math.max(
        progress.retries === 0 ? 10_000 : 30_000,
        error.retryAfterMs ?? 0,
      );
      if (error.retryable && progress.retries < 2 && delayMs <= 120_000) {
        progress.retries++;
        return { done: false, delayMs };
      }
      progress.retries = 0;
      if (readingPage) {
        issue(
          progress.scan,
          error.code === "contract" ? "index_contract" : "index_unavailable",
        );
        progress.indexingDone = true;
        selectCandidates(progress, window);
      } else {
        issue(progress.scan, "rpc_unavailable");
        progress.rpcOffset =
          error.retryAfterMs !== null
            ? progress.routes.length
            : progress.rpcOffset + 1;
      }
    }
  }
  return { done: false, delayMs: 0 };
}
