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
    <main className="shell message-page" id="main">
      <h1>Iceboxes</h1>
      <p className="my-3">Share the wait. Keep your decision private.</p>
      <Link
        className="action action-primary"
        href="/iceboxes/new"
        prefetch={false}
      >
        Create an Icebox
      </Link>
      {created.length > 0 && (
        <section className="returning" aria-labelledby="your-iceboxes">
          <h2 id="your-iceboxes">Your Iceboxes</h2>
          <ul>
            {created.map((box) => (
              <li key={box.id}>
                <Link href={`/iceboxes/${box.id}`} prefetch={false}>
                  <Snowflake size={18} aria-hidden="true" />
                  <span>
                    <strong>{box.symbol}</strong> · {box.name}
                  </span>
                  <span className="returning-state">
                    <LocalTime value={box.deadline} />
                  </span>
                  <ArrowRight size={17} aria-hidden="true" />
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
