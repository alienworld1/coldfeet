import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import Decimal from "decimal.js";
import satori from "satori";
import { Mascot } from "@/components/mascot";
import { clockLabel, money, percent, shortAddress } from "@/lib/format";
import { timingLabels } from "@/lib/sharing";
import {
  durationLabels,
  finalLabels,
  intentLabel,
  reflectionLabels,
} from "@/lib/tickets";
import type { Receipt } from "./receipt-data";

const ink = "#172d43";
const paper = "#f1f5f2";
const ice = "#b5e4f4";
const edge = "#468fdb";
const muted = "#4c6574";
const border = "#c0d0d7";
const width = 1080;
const height = 1350;

let fonts: ReturnType<typeof loadFonts> | undefined;

async function loadFonts() {
  const [inter, spaceGrotesk, plex] = await Promise.all([
    readFile(
      join(
        process.cwd(),
        "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
      ),
    ),
    readFile(
      join(
        process.cwd(),
        "node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2",
      ),
    ),
    readFile(
      join(
        process.cwd(),
        "node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff",
      ),
    ),
  ]);
  return [
    { name: "Inter", data: inter },
    { name: "Space Grotesk", data: spaceGrotesk },
    { name: "IBM Plex Mono", data: plex },
  ];
}

function utc(value: string) {
  return new Date(value).toISOString().replace("T", " ").slice(0, 19);
}

function changeLabel(change: string | null) {
  if (change === null) return "Price change unavailable";
  const value = new Decimal(change);
  return value.e >= 10
    ? `${value.isPositive() ? "+" : ""}${value.toExponential(2)}%`
    : percent(change);
}

function ReceiptCard({ data }: { data: Receipt }) {
  const { disclosed, confession, market } = data;
  const decision = data.final
    ? finalLabels[data.side][data.final]
    : "No decision recorded";
  const name = data.name.replace(/\s+/g, " ");
  const note = disclosed.note?.replace(/\s+/g, " ").trim();
  const compact =
    name.length > 50 ||
    (note?.length ?? 0) > 100 ||
    Boolean(disclosed.address || disclosed.signature);
  return (
    <div
      style={{
        display: "flex",
        width,
        height,
        padding: 72,
        boxSizing: "border-box",
        background: ice,
        color: ink,
        fontFamily: "Inter",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: 936,
          height: 1206,
          boxSizing: "border-box",
          borderRadius: 30,
          border: `2px solid ${border}`,
          background: paper,
          padding: compact ? "26px 38px" : "40px 44px",
          gap: compact ? 10 : 24,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            height: compact ? 60 : 78,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              fontFamily: "Space Grotesk",
              fontSize: compact ? 45 : 59,
              letterSpacing: -3,
            }}
          >
            <Mascot
              small
              size={compact ? 60 : 76}
              colors={{ ink, ice, surface: paper, edge }}
            />
            coldfeet
          </div>
          <div
            style={{
              display: "flex",
              border: `2px solid ${confession ? "#74351e" : border}`,
              borderRadius: 8,
              padding: "8px 14px",
              color: confession ? "#74351e" : muted,
              background: confession ? "#fce0cf" : paper,
              fontFamily: "IBM Plex Mono",
              fontSize: compact ? 26 : 30,
              letterSpacing: 1,
            }}
          >
            {confession ? "CONFESSION" : "TICKET / THAWED"}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <div style={{ color: muted, fontSize: compact ? 28 : 36 }}>
            {intentLabel(data.side)} · {durationLabels[data.duration]} cooldown
          </div>
          <div
            style={{
              fontFamily: "Space Grotesk",
              fontSize: compact ? (name.length > 100 ? 32 : 38) : 65,
              lineHeight: 1.05,
              wordBreak: compact ? "break-all" : "normal",
              overflowWrap: "break-word",
            }}
          >
            {name}
          </div>
          <div
            style={{
              fontFamily: "IBM Plex Mono",
              color: muted,
              fontSize: compact ? 24 : 31,
              wordBreak: "break-all",
            }}
          >
            {data.symbol} · Solana · {shortAddress(data.mint)}
          </div>
          <div
            style={{ fontSize: compact ? 27 : 35, overflowWrap: "break-word" }}
          >
            {data.reason}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            borderTop: `2px dashed ${border}`,
            paddingTop: compact ? 10 : 24,
            fontSize: compact ? 30 : 38,
          }}
        >
          Decision · {decision}
        </div>
        {confession && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              color: "#74351e",
              fontSize: compact ? 27 : 36,
            }}
          >
            {confession.walletMatch && (
              <div>
                {data.side === "buy" ? "Early purchase" : "Early sale"} found in
                monitored wallet
              </div>
            )}
            {confession.elapsed !== null && (
              <div>
                Trade observed {clockLabel(confession.elapsed)} after joining
              </div>
            )}
            {confession.reported && <div>Reported an early trade</div>}
          </div>
        )}
        {market ? (
          <MarketBox data={data} market={market} compact={compact} />
        ) : (
          <DecisionBox data={data} compact={compact} />
        )}
        {disclosed.amount && (
          <div style={{ fontSize: compact ? 27 : 34 }}>
            Intended amount · {money(disclosed.amount)}
          </div>
        )}
        {disclosed.address && (
          <div style={{ fontSize: 24, wordBreak: "break-all" }}>
            Wallet · {disclosed.address}
          </div>
        )}
        {disclosed.signature && (
          <div style={{ fontSize: 24, wordBreak: "break-all" }}>
            Transaction · {disclosed.signature}
          </div>
        )}
        {note && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              fontSize: compact ? 25 : 32,
            }}
          >
            <div style={{ color: muted }}>Personal note</div>
            <div
              style={{
                fontSize: compact
                  ? note.length > 400
                    ? 20
                    : note.length > 250
                      ? 23
                      : 28
                  : 31,
                lineHeight: 1.1,
                wordBreak: "break-all",
              }}
            >
              {note}
            </div>
          </div>
        )}
        <div
          style={{
            display: "flex",
            marginTop: "auto",
            paddingTop: 8,
            color: muted,
            fontSize: compact ? 26 : 32,
          }}
        >
          {market
            ? "Powered by CoinGecko API · coingecko.com/en/api"
            : "ColdFeet · Decision receipt"}
        </div>
      </div>
    </div>
  );
}

function MarketBox({
  data,
  market,
  compact,
}: {
  data: Receipt;
  market: NonNullable<Receipt["market"]>;
  compact: boolean;
}) {
  const { start, expiry } = market;
  const freshness =
    expiry && expiry.freshness !== start.freshness
      ? `Freshness ${start.freshness} at start, ${expiry.freshness} at expiry`
      : `Provider freshness ${start.freshness}`;
  const marketInterval =
    start.fetchedAt && expiry?.fetchedAt
      ? `${utc(start.fetchedAt)} to ${utc(expiry.fetchedAt)} UTC`
      : start.fetchedAt
        ? `Start sample ${utc(start.fetchedAt)} UTC`
        : "Start sample time unavailable";
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: compact ? 3 : 10,
        background: "#e4ebeb",
        borderRadius: 14,
        padding: compact ? "9px 16px" : "25px 28px",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: compact ? "row" : "column",
          flexWrap: compact ? "wrap" : "nowrap",
          alignItems: compact ? "center" : "flex-start",
          gap: compact ? 10 : 0,
          fontSize: compact ? 26 : 34,
        }}
      >
        Tracked pool price
        <span
          style={{
            fontFamily: "IBM Plex Mono",
            fontSize: compact
              ? market.change === null
                ? 30
                : 45
              : market.change === null
                ? 48
                : 80,
          }}
        >
          {changeLabel(market.change)}
        </span>
      </div>
      <div
        style={{
          color: muted,
          fontSize: compact ? 25 : 35,
          overflowWrap: "break-word",
        }}
      >
        {timingLabels[market.timing]} · {freshness}
      </div>
      <div
        style={{
          color: muted,
          fontFamily: "IBM Plex Mono",
          fontSize: compact ? 23 : 30,
          overflowWrap: "break-word",
        }}
      >
        {marketInterval}
      </div>
      {!expiry?.fetchedAt && (
        <div style={{ color: muted, fontSize: compact ? 25 : 32 }}>
          Scheduled expiry {utc(data.deadline)} UTC
        </div>
      )}
    </div>
  );
}

function DecisionBox({ data, compact }: { data: Receipt; compact: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: compact ? 4 : 10,
        background: "#e4ebeb",
        borderRadius: 14,
        padding: compact ? "12px 16px" : "25px 28px",
      }}
    >
      <div
        style={{
          fontFamily: "Space Grotesk",
          fontSize: compact ? 30 : 42,
          lineHeight: 1.1,
        }}
      >
        {data.endedEarlySeconds !== null
          ? `Ended wait after ${clockLabel(data.endedEarlySeconds)}`
          : `${durationLabels[data.duration]} cooldown completed`}
      </div>
      <div
        style={{
          color: muted,
          fontFamily: "IBM Plex Mono",
          fontSize: compact ? 23 : 30,
          overflowWrap: "break-word",
        }}
      >
        {utc(data.startsAt)} to {utc(data.endedEarlyAt ?? data.deadline)} UTC
      </div>
      {data.reflection !== "skip" && (
        <div style={{ color: muted, fontSize: compact ? 25 : 33 }}>
          Before opening · {reflectionLabels[data.side][data.reflection]}
        </div>
      )}
    </div>
  );
}

export async function renderReceiptSvg(data: Receipt, embedFont = true) {
  const loaded = await (fonts ??= loadFonts().catch((error: unknown) => {
    fonts = undefined;
    throw error;
  }));
  return satori(<ReceiptCard data={data} />, {
    width,
    height,
    fonts: loaded,
    embedFont,
  });
}

export async function renderReceipt(data: Receipt) {
  const svg = await renderReceiptSvg(data);
  return new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
}
