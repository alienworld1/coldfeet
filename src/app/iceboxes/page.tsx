import Link from "next/link";
import { ArrowRight, Snowflake } from "lucide-react";
import { ConnectTelegram } from "@/components/telegram-link";
import { LocalTime } from "@/components/local-time";
import { createdIceboxes } from "@/server/icebox-service";
import { actorId } from "@/server/session";
import { telegramConfig } from "@/server/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Iceboxes | ColdFeet" };

export default async function Iceboxes() {
  const actor = await actorId();
  const created = actor ? await createdIceboxes(actor) : [];
  return (
    <main className="shell max-w-[760px] space-y-6 pt-8 pb-16" id="main">
      <div className="space-y-2">
        <h1 className="text-4xl font-bold tracking-tight">Iceboxes</h1>
        <p className="text-muted">
          Share the wait. Keep your decision private.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          className="action action-primary"
          href="/iceboxes/new"
          prefetch={false}
        >
          Create an Icebox
        </Link>
        <Link
          className="action action-secondary"
          href="/telegram"
          prefetch={false}
        >
          Use Slush in Telegram <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
      {created.length > 0 && (
        <section className="returning" aria-labelledby="your-iceboxes">
          <h2 id="your-iceboxes">Your Iceboxes</h2>
          <ul>
            {created.map((box) => (
              <li key={box.id}>
                <Link
                  href={`/iceboxes/${box.id}`}
                  prefetch={false}
                  className="stub-row stub-row-ice"
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <Snowflake
                      size={16}
                      className="shrink-0 text-muted"
                      aria-hidden="true"
                    />
                    <span className="meta-chip meta-chip-mono">
                      {box.symbol}
                    </span>
                    <span className="font-medium">{box.name}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted">
                      <LocalTime value={box.deadline} />
                    </span>
                    <ArrowRight
                      size={16}
                      className="arrow-nudge text-muted"
                      aria-hidden="true"
                    />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {telegramConfig() && <ConnectTelegram />}
    </main>
  );
}
