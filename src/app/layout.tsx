import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/space-grotesk/wght.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-600.css";
import { Mascot } from "@/components/mascot";
import { ThemeControl } from "@/components/theme-control";
import "./globals.css";

export const metadata: Metadata = {
  title: "ColdFeet",
  description: "Put that decision on ice. Give it a minute.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html:
              "try{if(localStorage.getItem('coldfeet-theme')==='dark')document.documentElement.dataset.theme='dark'}catch{}",
          }}
        />
      </head>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="site-header">
          <div className="shell header-row">
            <Link
              href="/"
              className="wordmark"
              prefetch={false}
              aria-label="ColdFeet home"
            >
              <Mascot small className="size-9" /> coldfeet
            </Link>
            <div className="flex items-center gap-3 sm:gap-5">
              <Link className="text-action" href="/record" prefetch={false}>
                My Record
              </Link>
              <ThemeControl />
            </div>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
