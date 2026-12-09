import type { Side } from "./tickets";

export const evidenceOutcomes = [
  "found",
  "none_found",
  "inconclusive",
] as const;
export type EvidenceOutcome = (typeof evidenceOutcomes)[number];
export type EvidenceStatus = EvidenceOutcome | "unchecked" | "checking";

export const evidenceIssueLabels = {
  index_unavailable: "CoinGecko request failed",
  index_contract: "CoinGecko returned incomplete or unexpected data",
  index_cursor: "CoinGecko pagination did not advance",
  page_limit: "Page limit reached",
  candidate_limit: "Transaction check limit reached",
  rpc_unavailable: "Finalized transaction data unavailable",
  attribution: "Some swaps could not be attributed",
  time: "Some transaction times were uncertain",
  interrupted: "Check was interrupted",
} as const;
export type EvidenceIssue = keyof typeof evidenceIssueLabels;

export type EvidenceMatch = {
  signature: string;
  blockAt: string;
  basis: "finalized_swap" | "finalized_native_swap";
};
export type EvidenceScan = {
  firstQueriedAt: string | null;
  pages: number;
  reachedEnd: boolean;
  candidates: number;
  candidateSignatures: string[];
  transactionsChecked: number;
  issues: EvidenceIssue[];
  matches: EvidenceMatch[];
};
export type EvidenceCorrection = "found_on_recheck" | "index_changed";
export type EvidenceCheck = Omit<EvidenceScan, "candidateSignatures"> & {
  sequence: number;
  checkedAt: string;
  outcome: EvidenceOutcome;
  correction: EvidenceCorrection | null;
};
export type WalletEvidence =
  | { status: "unchecked" }
  | {
      status: Exclude<EvidenceStatus, "unchecked">;
      address: string;
      startsAt: string;
      endsAt: string;
      recheckAt: string | null;
      history: EvidenceCheck[];
    };

export function evidenceLabel(status: EvidenceStatus, side: Side) {
  switch (status) {
    case "unchecked":
      return "No address checked";
    case "checking":
      return "Wallet check pending";
    case "found":
      return side === "buy" ? "Early purchase found" : "Early sale found";
    case "none_found":
      return "No early trade found";
    case "inconclusive":
      return "Couldn’t verify";
  }
}
