import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import type {
  EvidenceCorrection,
  EvidenceOutcome,
  EvidenceScan,
  WalletEvidence,
} from "@/lib/wallet-evidence";
import { db, type Transaction } from "./db";
import { evidenceChecks, walletJobs } from "./schema";

const delays = [30_000, 300_000, 1_800_000];

export async function scheduleWalletChecks(
  tx: Transaction,
  participationId: string,
  endsAt: string,
) {
  await tx
    .insert(walletJobs)
    .values(
      delays.map((delay, index) => ({
        participationId,
        sequence: index + 1,
        runAt: new Date(Date.parse(endsAt) + delay).toISOString(),
      })),
    )
    .onConflictDoUpdate({
      target: [walletJobs.participationId, walletJobs.sequence],
      set: { runAt: sql`excluded.run_at` },
      setWhere: eq(walletJobs.state, "pending"),
    });
}

export function reconcileWalletCheck(
  scan: EvidenceScan,
  previous: {
    effectiveOutcome: EvidenceOutcome;
    scan: EvidenceScan;
    outcome: EvidenceOutcome;
  }[],
) {
  const outcome: EvidenceOutcome = scan.matches.length
    ? "found"
    : scan.reachedEnd && !scan.issues.length
      ? "none_found"
      : "inconclusive";
  const latest = previous.at(-1);
  const priorSignatures = new Set(
    previous.flatMap((check) =>
      check.scan.matches.map((match) => match.signature),
    ),
  );
  const lostMatch =
    scan.reachedEnd &&
    !scan.issues.length &&
    [...priorSignatures].some(
      (signature) =>
        !scan.matches.some((match) => match.signature === signature),
    );
  let effectiveOutcome = outcome;
  let correction: EvidenceCorrection | null = null;
  if (lostMatch) {
    correction = "index_changed";
    if (outcome === "none_found") effectiveOutcome = "inconclusive";
  } else if (
    outcome === "found" &&
    latest &&
    latest.effectiveOutcome !== "found"
  ) {
    correction = "found_on_recheck";
  }
  if (outcome === "inconclusive" && latest?.effectiveOutcome === "found")
    effectiveOutcome = "found";
  return { outcome, effectiveOutcome, correction };
}

export async function walletEvidence(
  participationId: string,
  address: string | null,
  startsAt: string,
  endsAt: string,
): Promise<WalletEvidence> {
  if (!address) return { status: "unchecked" };
  // Read history and the next pending check in the same statement snapshot.
  const rows = await db()
    .select({
      runAt: walletJobs.runAt,
      state: walletJobs.state,
      check: evidenceChecks,
    })
    .from(walletJobs)
    .leftJoin(
      evidenceChecks,
      and(
        eq(evidenceChecks.participationId, walletJobs.participationId),
        eq(evidenceChecks.sequence, walletJobs.sequence),
      ),
    )
    .where(eq(walletJobs.participationId, participationId))
    .orderBy(asc(walletJobs.sequence));
  const checks = rows.flatMap((row) => (row.check ? [row.check] : []));
  const next = rows.find((row) => row.state !== "complete");
  return {
    address,
    startsAt: new Date(startsAt).toISOString(),
    endsAt: new Date(endsAt).toISOString(),
    status: checks.at(-1)?.effectiveOutcome ?? "checking",
    recheckAt: next ? new Date(next.runAt).toISOString() : null,
    history: checks.map(
      ({ sequence, checkedAt, outcome, correction, scan }) => ({
        firstQueriedAt: scan.firstQueriedAt,
        pages: scan.pages,
        reachedEnd: scan.reachedEnd,
        candidates: scan.candidates,
        transactionsChecked: scan.transactionsChecked,
        issues: scan.issues,
        matches: scan.matches,
        sequence,
        checkedAt: new Date(checkedAt).toISOString(),
        outcome,
        correction,
      }),
    ),
  };
}
