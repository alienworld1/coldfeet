import { ChevronDown, ExternalLink } from "lucide-react";
import { shortAddress } from "@/lib/format";
import type { TicketView } from "@/lib/tickets";
import {
  evidenceIssueLabels,
  evidenceLabel,
  type EvidenceCheck,
} from "@/lib/wallet-evidence";
import { LocalTime } from "./ticket-paper";

function Matches({ check }: { check: EvidenceCheck }) {
  if (!check.matches.length) return null;
  return (
    <ul className="mt-2 space-y-2">
      {check.matches.map((match) => (
        <li key={match.signature} className="text-sm">
          <a
            className="text-action inline-flex items-center gap-1"
            href={`https://explorer.solana.com/tx/${match.signature}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Transaction {shortAddress(match.signature)}
            <ExternalLink size={14} aria-hidden="true" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <div className="meta-strip mt-1">
            <LocalTime value={match.blockAt} />
            <span className="meta-chip">
              {match.basis === "finalized_native_swap"
                ? "Finalized swap (native SOL)"
                : "Finalized swap"}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function WalletEvidencePanel({
  ticket,
  refresh,
  refreshing,
}: {
  ticket: Extract<TicketView, { state: "opened" }>;
  refresh: () => void;
  refreshing: boolean;
}) {
  const { evidence, side, adherence, reportedAction } = ticket;
  const latest =
    evidence.status === "unchecked" ? undefined : evidence.history.at(-1);
  const match =
    evidence.status === "found"
      ? evidence.history.findLast((check) => check.matches.length > 0)
      : undefined;
  const conflicts =
    match &&
    (adherence === "held" ||
      reportedAction === (side === "buy" ? "sold" : "bought"));

  const statusChipClass =
    evidence.status === "found"
      ? "meta-chip meta-chip-heat font-semibold"
      : evidence.status === "inconclusive"
        ? "meta-chip meta-chip-warn font-semibold"
        : "meta-chip font-semibold";

  return (
    <section
      className="mt-5 space-y-2.5 border-t border-[var(--border)] pt-4"
      aria-labelledby="wallet-evidence-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="wallet-evidence-heading" className="font-semibold">
          Did You Cave?
        </h3>
        <span className={statusChipClass} role="status">
          {evidenceLabel(evidence.status, side)}
        </span>
      </div>
      {!match && adherence === "caved" && (
        <p className="text-sm text-muted">At least you’re honest.</p>
      )}
      {evidence.status !== "unchecked" && (
        <>
          <div className="rounded-lg bg-[var(--surface-muted)] px-3 py-2.5 text-xs text-muted">
            <span className="block break-all font-mono text-foreground">
              {evidence.address}
            </span>
            <span className="mt-1 block">
              <LocalTime value={evidence.startsAt} /> to{" "}
              <LocalTime value={evidence.endsAt} />
            </span>
          </div>
          {match && (
            <>
              <p className="text-sm font-medium">
                That didn’t last long.{" "}
                <span className="font-normal text-muted">
                  Observed in the monitored address.
                </span>
              </p>
              <Matches check={match} />
            </>
          )}
          {conflicts && (
            <p className="text-sm">
              You{" "}
              {adherence === "held"
                ? "reported holding"
                : `reported that you ${reportedAction}`}
              . The monitored address shows an early{" "}
              {side === "buy" ? "purchase" : "sale"}.
            </p>
          )}
          {evidence.status === "none_found" && (
            <p className="text-sm text-muted">
              Within CoinGecko’s indexed trades for this address and time
              window.
            </p>
          )}
          {latest && (
            <>
              <div className="meta-strip">
                <span>
                  Last checked <LocalTime value={latest.checkedAt} />
                </span>
                {(latest.issues.length > 0 || !latest.reachedEnd) && (
                  <span className="meta-chip meta-chip-warn">
                    Incomplete coverage
                  </span>
                )}
              </div>
              {latest.correction === "index_changed" && (
                <p className="text-sm">
                  A previous match was missing from the latest index results. It
                  remains in check history.
                </p>
              )}
              <details className="context disclosure">
                <summary>
                  <span>Check history</span>
                  <ChevronDown
                    size={15}
                    className="disclosure-chevron"
                    aria-hidden="true"
                  />
                </summary>
                <ol className="space-y-3 pb-3">
                  {evidence.history.toReversed().map((check) => (
                    <li
                      key={check.sequence}
                      className="space-y-1.5 border-t border-[var(--border)] pt-2.5"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <strong className="text-sm">
                          {evidenceLabel(check.outcome, side)}
                        </strong>
                        <span className="time-detail">
                          <LocalTime value={check.checkedAt} />
                        </span>
                      </div>
                      <div className="meta-strip">
                        <span className="meta-chip">
                          {check.pages} indexed{" "}
                          {check.pages === 1 ? "page" : "pages"}
                        </span>
                        <span
                          className={
                            check.reachedEnd
                              ? "meta-chip"
                              : "meta-chip meta-chip-warn"
                          }
                        >
                          {check.reachedEnd
                            ? "End of index reached"
                            : "Index incomplete"}
                        </span>
                        <span className="meta-chip">
                          {check.transactionsChecked} of {check.candidates}{" "}
                          candidate transactions checked
                        </span>
                      </div>
                      {check.firstQueriedAt && (
                        <p className="time-detail">
                          Index queried{" "}
                          <LocalTime value={check.firstQueriedAt} />
                        </p>
                      )}
                      {check.issues.length > 0 && (
                        <div className="meta-strip">
                          {check.issues.map((issue) => (
                            <span
                              key={issue}
                              className="meta-chip meta-chip-warn"
                            >
                              {evidenceIssueLabels[issue]}
                            </span>
                          ))}
                        </div>
                      )}
                      {check.correction === "found_on_recheck" && (
                        <p className="time-detail">
                          A qualifying swap was confirmed on recheck.
                        </p>
                      )}
                      {check.correction === "index_changed" && (
                        <p className="time-detail">
                          A previous match was missing from this scan.
                        </p>
                      )}
                      <Matches check={check} />
                    </li>
                  ))}
                </ol>
              </details>
            </>
          )}
          {evidence.recheckAt && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {latest && (
                <p className="time-detail">
                  Next check <LocalTime value={evidence.recheckAt} />
                </p>
              )}
              <button
                className="text-action"
                type="button"
                onClick={refresh}
                disabled={refreshing}
              >
                {refreshing ? "Checking…" : "Refresh wallet status"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
