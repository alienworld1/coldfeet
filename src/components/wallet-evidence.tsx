import { ExternalLink } from "lucide-react";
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
          <p className="time-detail">
            <LocalTime value={match.blockAt} /> ·{" "}
            {match.basis === "finalized_native_swap"
              ? "Finalized swap with native SOL"
              : "Finalized swap"}
          </p>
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

  return (
    <section
      className="mt-5 space-y-2 border-t border-[var(--border)] pt-4"
      aria-labelledby="wallet-evidence-heading"
    >
      <h3 id="wallet-evidence-heading" className="font-semibold">
        Did You Cave?
      </h3>
      <p className="text-sm font-semibold" role="status">
        {evidenceLabel(evidence.status, side)}
      </p>
      {!match && adherence === "caved" && (
        <p className="text-sm text-muted">At least you’re honest.</p>
      )}
      {evidence.status !== "unchecked" && (
        <>
          <p className="time-detail">
            <span className="block break-all font-mono">
              {evidence.address}
            </span>
            <LocalTime value={evidence.startsAt} /> to{" "}
            <LocalTime value={evidence.endsAt} />
          </p>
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
            <p className="text-sm">
              Within CoinGecko’s indexed trades for this address and time
              window.
            </p>
          )}
          {latest && (
            <>
              <p className="time-detail">
                Last checked <LocalTime value={latest.checkedAt} />
                {(latest.issues.length > 0 || !latest.reachedEnd) &&
                  " · Incomplete coverage"}
              </p>
              {latest.correction === "index_changed" && (
                <p className="text-sm">
                  A previous match was missing from the latest index results. It
                  remains in check history.
                </p>
              )}
              <details className="context">
                <summary>Check history</summary>
                <ol className="space-y-3">
                  {evidence.history.toReversed().map((check) => (
                    <li
                      key={check.sequence}
                      className="border-t border-[var(--border)] pt-2"
                    >
                      <strong className="text-sm">
                        {evidenceLabel(check.outcome, side)}
                      </strong>
                      <p className="time-detail">
                        <LocalTime value={check.checkedAt} />
                      </p>
                      <p className="time-detail">
                        {check.pages} indexed{" "}
                        {check.pages === 1 ? "page" : "pages"} ·{" "}
                        {check.reachedEnd
                          ? "End of index reached"
                          : "Index incomplete"}{" "}
                        · {check.transactionsChecked} of {check.candidates}{" "}
                        candidate transactions checked
                      </p>
                      {check.firstQueriedAt && (
                        <p className="time-detail">
                          Index queried{" "}
                          <LocalTime value={check.firstQueriedAt} />
                        </p>
                      )}
                      {check.issues.length > 0 && (
                        <p className="time-detail">
                          {check.issues
                            .map((issue) => evidenceIssueLabels[issue])
                            .join(" · ")}
                        </p>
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
