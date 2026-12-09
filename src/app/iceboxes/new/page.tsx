import { StartTicket } from "@/components/start-ticket";

export const metadata = { title: "Create an Icebox | ColdFeet" };

export default function NewIcebox() {
  return (
    <main className="shell home" id="main">
      <div className="hero">
        <div>
          <h1>Create an Icebox</h1>
          <p>Share one cooldown. Everyone keeps their own ticket.</p>
        </div>
      </div>
      <StartTicket shared />
    </main>
  );
}
