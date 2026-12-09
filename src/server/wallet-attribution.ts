import { createHash } from "node:crypto";
import { getBase58Encoder, isAddress, isSignature } from "@solana/kit";
import { z } from "zod";
import type { EvidenceMatch } from "@/lib/wallet-evidence";
import type { Side } from "@/lib/tickets";
import { WRAPPED_SOL } from "./market-facts";

const solanaAddress = z.string().refine(isAddress);
const txSignature = z.string().refine(isSignature);
const rawAmount = z
  .string()
  .regex(/^\d{1,20}$/)
  .transform(BigInt);
const lamports = z
  .union([z.number().int().nonnegative(), z.bigint()])
  .transform(BigInt);
const instruction = z.object({
  programId: solanaAddress,
  data: z.string().max(3000).optional(),
  accounts: z.array(solanaAddress).max(256).optional(),
  parsed: z
    .object({ type: z.string(), info: z.record(z.string(), z.unknown()) })
    .optional(),
});
const balance = z.object({
  accountIndex: z.number().int().min(0).max(255),
  mint: solanaAddress,
  owner: solanaAddress.optional(),
  uiTokenAmount: z.object({ amount: rawAmount }),
});
const transaction = z.object({
  blockTime: z.union([z.number().int().nonnegative(), z.bigint()]).nullable(),
  transaction: z.object({
    signatures: z.array(txSignature).max(64),
    message: z.object({
      accountKeys: z
        .array(z.object({ pubkey: solanaAddress, signer: z.boolean() }))
        .max(256),
      instructions: z.array(instruction).max(256),
    }),
  }),
  meta: z
    .object({
      err: z.unknown(),
      preBalances: z.array(lamports).max(256),
      postBalances: z.array(lamports).max(256),
      preTokenBalances: z.array(balance).max(256).optional(),
      postTokenBalances: z.array(balance).max(256).optional(),
      innerInstructions: z
        .array(
          z.object({
            index: z.number().int().min(0).max(255),
            instructions: z.array(instruction).max(512),
          }),
        )
        .max(256)
        .nullish(),
    })
    .nullable(),
});

const system = "11111111111111111111111111111111";
const associatedToken = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const tokens = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
]);
const simplePrograms = new Set([
  system,
  associatedToken,
  ...tokens,
  "ComputeBudget111111111111111111111111111111",
]);

const jupiter = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
// Authority, source and destination account positions in Jupiter route instructions.
// The declared endpoints prevent a routing leg or fee account from passing as a user swap.
const jupiterLayouts = new Map<string, readonly [number, number, number]>();
function registerRoutes(
  names: string[],
  accounts: readonly [number, number, number],
) {
  for (const name of names) {
    const tag = createHash("sha256")
      .update(`global:${name}`)
      .digest("hex")
      .slice(0, 16);
    jupiterLayouts.set(tag, accounts);
  }
}
registerRoutes(["route", "route_with_token_ledger"], [1, 2, 3]);
registerRoutes(
  [
    "shared_accounts_route",
    "shared_accounts_route_with_token_ledger",
    "shared_accounts_exact_out_route",
  ],
  [2, 3, 6],
);
registerRoutes(["route_v2"], [0, 1, 2]);

const base58 = getBase58Encoder();
function swapAccounts(ix: Instruction) {
  if (ix.programId !== jupiter || !ix.data || !ix.accounts) return null;
  try {
    const tag = Buffer.from(base58.encode(ix.data).slice(0, 8)).toString("hex");
    const layout = jupiterLayouts.get(tag);
    if (!layout) return null;
    const [authority, source, destination] = layout.map(
      (index) => ix.accounts?.[index],
    );
    return authority && source && destination
      ? { authority, source, destination }
      : null;
  } catch {
    return null;
  }
}

export type WalletWindow = {
  address: string;
  mint: string;
  side: Side;
  startsAt: string;
  endsAt: string;
};
export type IndexedRoute = {
  signature: string;
  legs: {
    from: string;
    to: string;
    blockAt: string | null;
    address: string | null;
    fromAmount: string | null;
    toAmount: string | null;
    anomalous: boolean | null;
  }[];
};

export function timeInWindow(blockMs: number, window: WalletWindow) {
  const start = Date.parse(window.startsAt);
  const end = Date.parse(window.endsAt);
  if (start >= end || blockMs >= end || blockMs + 1000 <= start)
    return "outside";
  if (blockMs < start || blockMs + 1000 > end) return "uncertain";
  return "inside";
}

type Instruction = z.infer<typeof instruction>;
type Balance = z.infer<typeof balance>;
type Account = { mint: string; owner: string };
type Transfer = {
  source: string;
  destination: string;
  authority: string;
  amount: bigint;
  mint?: string;
};
const transferInfo = z.object({
  source: solanaAddress,
  destination: solanaAddress,
  authority: solanaAddress,
  mint: solanaAddress.optional(),
  amount: rawAmount.optional(),
  tokenAmount: z.object({ amount: rawAmount }).optional(),
});
const initializeInfo = z.object({
  account: solanaAddress,
  mint: solanaAddress,
  owner: solanaAddress,
});

function transfersOf(instructions: Instruction[]) {
  const transfers: Transfer[] = [];
  for (const { parsed, programId } of instructions) {
    if (!tokens.has(programId)) continue;
    if (!parsed) return null;
    if (!["transfer", "transferChecked"].includes(parsed.type)) continue;
    const decoded = transferInfo.safeParse(parsed.info);
    if (!decoded.success) return null;
    const { tokenAmount, ...rest } = decoded.data;
    const amount = tokenAmount?.amount ?? rest.amount;
    if (amount === undefined) return null;
    transfers.push({ ...rest, amount });
  }
  return transfers;
}

function addressBook(
  keys: string[],
  balances: Balance[],
  instructions: Instruction[],
) {
  const accounts = new Map<string, Account>();
  for (const row of balances) {
    const key = keys[row.accountIndex];
    if (!key || !row.owner) return null;
    const previous = accounts.get(key);
    if (
      previous &&
      (previous.mint !== row.mint || previous.owner !== row.owner)
    )
      return null;
    accounts.set(key, { mint: row.mint, owner: row.owner });
  }
  const initialized = new Set<string>();
  for (const { programId, parsed } of instructions) {
    if (
      !tokens.has(programId) ||
      !parsed ||
      ![
        "initializeAccount",
        "initializeAccount2",
        "initializeAccount3",
      ].includes(parsed.type)
    )
      continue;
    const decoded = initializeInfo.safeParse(parsed.info);
    if (!decoded.success) return null;
    const { account, mint, owner } = decoded.data;
    const previous = accounts.get(account);
    if (
      initialized.has(account) ||
      (previous && (previous.mint !== mint || previous.owner !== owner))
    )
      return null;
    accounts.set(account, { mint, owner });
    initialized.add(account);
  }
  return { accounts, initialized };
}

function walletTransfers(
  instructions: Instruction[],
  accounts: Map<string, Account>,
  wallet: string,
) {
  const transfers = transfersOf(instructions);
  if (!transfers) return null;
  const net = new Map<string, bigint>();
  for (const { source, destination, authority, mint, amount } of transfers) {
    const from = accounts.get(source);
    const to = accounts.get(destination);
    const fromWallet = from?.owner === wallet;
    const toWallet = to?.owner === wallet;
    if (!fromWallet && !toWallet && (from || authority !== wallet)) continue;
    if (
      !from ||
      !to ||
      from.mint !== to.mint ||
      (mint && mint !== from.mint) ||
      (fromWallet && authority !== wallet)
    )
      return null;
    if (fromWallet) net.set(source, (net.get(source) ?? 0n) - amount);
    if (toWallet) net.set(destination, (net.get(destination) ?? 0n) + amount);
  }
  return net;
}

const rejectedTokenOps = /^(setAuthority|mintTo|burn|transferCheckedWithFee)/;
type Attribution =
  | { kind: "match"; match: EvidenceMatch }
  | { kind: "excluded" | "uncertain" | "time" };

export function attributeSwap(
  input: unknown,
  route: IndexedRoute,
  window: WalletWindow,
): Attribution {
  const decoded = transaction.safeParse(input);
  if (!decoded.success) return { kind: "uncertain" };
  const { blockTime, transaction: tx, meta } = decoded.data;
  if (!meta || tx.signatures[0] !== route.signature || meta.err === undefined)
    return { kind: "uncertain" };
  if (meta.err !== null) return { kind: "excluded" };
  const blockMs = Number(blockTime) * 1000;
  if (
    blockTime === null ||
    !Number.isSafeInteger(blockMs) ||
    blockMs <= 0 ||
    blockMs > 8.64e15
  )
    return { kind: "time" };
  // A provider timestamp that disagrees with finalized block time cannot establish absence.
  if (
    route.legs.some(
      (leg) => leg.blockAt !== null && Date.parse(leg.blockAt) !== blockMs,
    )
  )
    return { kind: "time" };
  const time = timeInWindow(blockMs, window);
  if (time !== "inside")
    return { kind: time === "outside" ? "excluded" : "time" };
  if (
    !tx.message.accountKeys.some(
      (key) => key.pubkey === window.address && key.signer,
    ) ||
    route.legs.some((leg) => leg.address !== window.address)
  )
    return { kind: "uncertain" };

  const outer = tx.message.instructions;
  if (outer.every((ix) => simplePrograms.has(ix.programId)))
    return { kind: "excluded" };
  const swaps = outer.flatMap((ix, index) => {
    const endpoints = swapAccounts(ix);
    return endpoints ? [{ ...endpoints, index }] : [];
  });
  if (
    swaps.length !== 1 ||
    !meta.innerInstructions ||
    !meta.preTokenBalances ||
    !meta.postTokenBalances
  )
    return { kind: "uncertain" };

  const groups = meta.innerInstructions;
  const trace = outer.flatMap((ix, index) => [
    ix,
    ...groups
      .filter((group) => group.index === index)
      .flatMap((group) => group.instructions),
  ]);
  const keys: string[] = tx.message.accountKeys.map(
    (account) => account.pubkey,
  );
  const book = addressBook(
    keys,
    [...meta.preTokenBalances, ...meta.postTokenBalances],
    trace,
  );
  if (!book) return { kind: "uncertain" };
  const { accounts, initialized } = book;
  const { index: swapIndex, authority, source, destination } = swaps[0];
  const swapInstructions = meta.innerInstructions.find(
    (group) => group.index === swapIndex,
  )?.instructions;
  if (!swapInstructions?.length) return { kind: "uncertain" };
  const swapNet = walletTransfers(swapInstructions, accounts, window.address);
  const totalNet = walletTransfers(trace, accounts, window.address);
  const inputAccount = accounts.get(source);
  const outputAccount = accounts.get(destination);
  if (
    !swapNet ||
    !totalNet ||
    authority !== window.address ||
    inputAccount?.owner !== window.address ||
    outputAccount?.owner !== window.address ||
    (swapNet.get(source) ?? 0n) >= 0n ||
    (swapNet.get(destination) ?? 0n) <= 0n
  )
    return { kind: "uncertain" };

  if (
    trace.some(
      ({ programId, parsed }) =>
        tokens.has(programId) && parsed && rejectedTokenOps.test(parsed.type),
    )
  )
    return { kind: "uncertain" };
  const pre = new Map(
    meta.preTokenBalances.map((row) => [
      keys[row.accountIndex],
      row.uiTokenAmount.amount,
    ]),
  );
  const post = new Map(
    meta.postTokenBalances.map((row) => [
      keys[row.accountIndex],
      row.uiTokenAmount.amount,
    ]),
  );
  const mintNet = new Map<string, bigint>();
  let targetTotal = 0n;
  let native = false;
  for (const [account, { mint, owner }] of accounts) {
    if (owner !== window.address) continue;
    const value = swapNet.get(account) ?? 0n;
    const total = totalNet.get(account) ?? 0n;
    const index = keys.indexOf(account);
    const closed = trace.find(
      (ix) =>
        tokens.has(ix.programId) &&
        ix.parsed?.type === "closeAccount" &&
        ix.parsed.info.account === account,
    )?.parsed?.info;
    const created = initialized.has(account) && meta.preBalances[index] === 0n;
    const removed =
      closed?.owner === window.address && meta.postBalances[index] === 0n;
    const before = pre.get(account) ?? (created ? 0n : undefined);
    const after = post.get(account) ?? (removed ? 0n : undefined);
    if (before === undefined || after === undefined)
      return { kind: "uncertain" };
    if (after - before !== total) {
      // A just-created and closed WSOL account leaves no SPL balance rows. Prove the
      // payment or payout through its actual swap transfer, not the wallet lamport delta.
      if (
        mint !== WRAPPED_SOL ||
        !created ||
        !removed ||
        value === 0n ||
        total !== value
      )
        return { kind: "uncertain" };
      if (value > 0n && closed?.destination !== window.address)
        return { kind: "uncertain" };
      if (value < 0n) {
        let funded = 0n;
        for (const ix of trace) {
          const info = ix.parsed?.info;
          if (
            ix.programId !== system ||
            ix.parsed?.type !== "transfer" ||
            info?.destination !== account
          )
            continue;
          const amount = lamports.safeParse(info.lamports);
          if (info.source !== window.address || !amount.success)
            return { kind: "uncertain" };
          funded += amount.data;
        }
        if (
          funded !== -value ||
          !trace.some(
            (ix) =>
              tokens.has(ix.programId) &&
              ix.parsed?.type === "syncNative" &&
              ix.parsed.info.account === account,
          )
        )
          return { kind: "uncertain" };
      }
      native = true;
    }
    if (mint === window.mint) targetTotal += total;
    mintNet.set(mint, (mintNet.get(mint) ?? 0n) + value);
  }

  const acquired = [...mintNet].filter(([, amount]) => amount > 0n);
  const disposed = [...mintNet].filter(([, amount]) => amount < 0n);
  const target = mintNet.get(window.mint) ?? 0n;
  if (target === 0n)
    return { kind: targetTotal === 0n ? "excluded" : "uncertain" };
  if (targetTotal === 0n || targetTotal > 0n !== target > 0n)
    return { kind: "uncertain" };
  if (acquired.length !== 1 || disposed.length !== 1)
    return { kind: "uncertain" };
  const [[output]] = acquired;
  const [[inputMint]] = disposed;
  if (inputMint !== inputAccount.mint || output !== outputAccount.mint)
    return { kind: "uncertain" };
  if (
    !route.legs.some((leg) => leg.from === inputMint) ||
    !route.legs.some((leg) => leg.to === output) ||
    route.legs.some((leg) => leg.to === inputMint || leg.from === output)
  )
    return { kind: "uncertain" };
  const reachable = new Set([inputMint]);
  for (
    let pass = 0;
    pass < route.legs.length && !reachable.has(output);
    pass++
  ) {
    for (const leg of route.legs)
      if (reachable.has(leg.from)) reachable.add(leg.to);
  }
  if (!reachable.has(output)) return { kind: "uncertain" };
  if (target > 0n !== (window.side === "buy")) return { kind: "excluded" };
  return {
    kind: "match",
    match: {
      signature: route.signature,
      blockAt: new Date(blockMs).toISOString(),
      basis: native ? "finalized_native_swap" : "finalized_swap",
    },
  };
}
