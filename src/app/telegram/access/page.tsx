import { headers } from "next/headers";
import { TelegramAccess } from "@/components/telegram-link";

export const metadata = {
  title: "Open with Telegram | ColdFeet",
  robots: { index: false, follow: false },
};

export default async function TelegramAccessPage() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <main className="shell message-page" id="main">
      <script
        nonce={nonce}
        dangerouslySetInnerHTML={{
          __html: `(()=>{const value=location.hash.slice(1);
      if(!value)return;
      history.replaceState(history.state,"",location.pathname+location.search);
      document.addEventListener("coldfeet:telegram-access",e=>e.detail(value),{once:true});
      })()`,
        }}
      />
      <TelegramAccess />
    </main>
  );
}
