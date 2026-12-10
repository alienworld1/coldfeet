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
  marketReaction,
  reflectionLabels,
} from "@/lib/tickets";
import type { Receipt } from "./receipt-data";

const ink = "#172d43";
const paper = "#f1f5f2";
const ice = "#b5e4f4";
const edge = "#468fdb";
const chartStroke = "#205ca1";
const muted = "#4c6574";
const border = "#c0d0d7";
const controlBorder = "#718c9a";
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

function ReceiptSparkline({
  chart,
}: {
  chart: NonNullable<NonNullable<Receipt["market"]>["chart"]>;
}) {
  const { series, startsAt, deadline, startPrice, expiryPrice } = chart;
  const interval = series.intervalMinutes * 60_000;
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(deadline);
  const first = Math.ceil(startMs / interval) * interval;
  const candleMap = new Map(
    series.candles.map((candle) => [candle.startsAtMs, Number(candle.close)]),
  );
  const points = Array.from({ length: series.expected }, (_, index) => {
    const bucketStart = first + index * interval;
    const value = candleMap.get(bucketStart);
    return {
      time: bucketStart + interval,
      close: value !== undefined && Number.isFinite(value) ? value : null,
    };
  });
  const numericValues = points.flatMap((point) =>
    point.close !== null ? [point.close] : [],
  );
  const startNumeric =
    startPrice !== null && Number.isFinite(Number(startPrice))
      ? Number(startPrice)
      : null;
  const expiryNumeric =
    expiryPrice !== null && Number.isFinite(Number(expiryPrice))
      ? Number(expiryPrice)
      : null;
  if (startNumeric !== null) numericValues.push(startNumeric);
  if (expiryNumeric !== null) numericValues.push(expiryNumeric);
  if (numericValues.length < 2) return null;

  const svgWidth = 800;
  const svgHeight = 112;
  const padX = 14;
  const padY = 14;
  const minVal = Math.min(...numericValues);
  const maxVal = Math.max(...numericValues);
  const range = maxVal - minVal;
  const spanMs = Math.max(interval, endMs - startMs);

  const toX = (ms: number) =>
    padX +
    Math.min(1, Math.max(0, (ms - startMs) / spanMs)) * (svgWidth - padX * 2);
  const toY = (value: number) =>
    range === 0
      ? svgHeight / 2
      : padY + ((maxVal - value) / range) * (svgHeight - padY * 2);

  const runs: { x: string; y: string }[][] = [];
  let openRun: { x: string; y: string }[] | null = null;
  for (const point of points) {
    if (point.close === null) {
      openRun = null;
      continue;
    }
    const coord = {
      x: toX(point.time).toFixed(1),
      y: toY(point.close).toFixed(1),
    };
    if (!openRun) {
      openRun = [coord];
      runs.push(openRun);
    } else {
      openRun.push(coord);
    }
  }

  const refY = startNumeric !== null ? toY(startNumeric).toFixed(1) : null;

  return (
    <div style={{ display: "flex", marginTop: 6 }}>
      <svg
        width={svgWidth}
        height={svgHeight}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        fill="none"
      >
        {refY !== null && (
          <line
            x1={padX}
            y1={refY}
            x2={svgWidth - padX}
            y2={refY}
            stroke={controlBorder}
            strokeDasharray="6 6"
            strokeWidth={2}
          />
        )}
        {runs.map((run, index) =>
          run.length >= 2 ? (
            <path
              key={index}
              d={run
                .map(
                  (pt, ptIndex) =>
                    `${ptIndex === 0 ? "M" : "L"}${pt.x} ${pt.y}`,
                )
                .join(" ")}
              stroke={chartStroke}
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <circle
              key={index}
              cx={run[0].x}
              cy={run[0].y}
              r={3}
              fill={chartStroke}
            />
          ),
        )}
        {startNumeric !== null && (
          <circle
            cx={padX}
            cy={toY(startNumeric).toFixed(1)}
            r={6}
            fill={paper}
            stroke={chartStroke}
            strokeWidth={3}
          />
        )}
        {expiryNumeric !== null && (
          <circle
            cx={svgWidth - padX}
            cy={toY(expiryNumeric).toFixed(1)}
            r={6}
            fill={paper}
            stroke={chartStroke}
            strokeWidth={3}
          />
        )}
      </svg>
    </div>
  );
}

function ReceiptCard({ data }: { data: Receipt }) {
  const { disclosed, confession, market } = data;
  const decision = data.final
    ? finalLabels[data.side][data.final]
    : "No decision recorded";
  const name = data.name.replace(/\s+/g, " ");
  const note = disclosed.note?.replace(/\s+/g, " ").trim();
  const compact =
    name.length > 45 ||
    (note?.length ?? 0) > 80 ||
    Boolean(disclosed.address || disclosed.signature) ||
    Boolean(confession && market?.chart && (note || disclosed.amount));
  const dividerOffset = compact ? -49 : -55;
  return (
    <div
      style={{
        display: "flex",
        position: "relative",
        width,
        height,
        padding: 72,
        boxSizing: "border-box",
        background: ice,
        color: ink,
        fontFamily: "Inter",
      }}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        fill="none"
        style={{ position: "absolute", top: 0, left: 0 }}
      >
        <path
          d="M0 92 L92 0 M988 0 L1080 92 M0 1258 L92 1350 M988 1350 L1080 1258"
          stroke={edge}
          strokeWidth={3}
          opacity={0.45}
        />
      </svg>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          position: "relative",
          overflow: "hidden",
          width: 936,
          height: 1206,
          boxSizing: "border-box",
          borderRadius: 30,
          border: `2px solid ${border}`,
          background: paper,
          padding: compact ? "20px 38px" : "38px 44px",
          gap: compact ? 6 : 20,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            height: compact ? 58 : 76,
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
              size={compact ? 58 : 74}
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
              transform: "rotate(-2deg)",
            }}
          >
            {confession ? "CONFESSION" : "TICKET / THAWED"}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              color: muted,
              fontSize: compact ? 28 : 36,
            }}
          >
            <span>{intentLabel(data.side)}</span>
            <span
              style={{
                background: "#e4ebeb",
                color: ink,
                borderRadius: 8,
                padding: compact ? "2px 10px" : "4px 12px",
                fontFamily: "IBM Plex Mono",
                fontSize: compact ? 24 : 30,
              }}
            >
              {durationLabels[data.duration]} cooldown
            </span>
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
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 12,
              fontFamily: "IBM Plex Mono",
              color: muted,
              fontSize: compact ? 24 : 30,
              wordBreak: "break-all",
            }}
          >
            <span style={{ color: ink }}>{data.symbol}</span>
            <span>Solana</span>
            <span>{shortAddress(data.mint)}</span>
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
            position: "relative",
            borderTop: `2px dashed ${border}`,
            paddingTop: compact ? 10 : 20,
            fontSize: compact ? 30 : 38,
          }}
        >
          <div
            style={{
              position: "absolute",
              top: -12,
              left: dividerOffset,
              width: 22,
              height: 22,
              borderRadius: 11,
              background: ice,
              border: `2px solid ${border}`,
            }}
          />
          <div
            style={{
              position: "absolute",
              top: -12,
              right: dividerOffset,
              width: 22,
              height: 22,
              borderRadius: 11,
              background: ice,
              border: `2px solid ${border}`,
            }}
          />
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 14,
              flexWrap: "wrap",
            }}
          >
            <span style={{ color: muted }}>Decision</span>
            <span>{decision}</span>
          </div>
        </div>
        {confession && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              color: "#74351e",
              fontSize: compact ? 24 : 34,
            }}
          >
            {confession.elapsed !== null && (
              <div style={{ fontFamily: "Space Grotesk" }}>
                Asked for {durationLabels[data.duration]}. Lasted{" "}
                {clockLabel(confession.elapsed)}.
              </div>
            )}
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
          <div
            style={{
              display: "flex",
              gap: 12,
              flexWrap: "wrap",
              fontSize: compact ? 26 : 34,
            }}
          >
            <span style={{ color: muted }}>Intended amount</span>
            <span>{money(disclosed.amount)}</span>
          </div>
        )}
        {disclosed.address && (
          <div
            style={{
              display: "flex",
              gap: 12,
              flexWrap: "wrap",
              fontSize: 23,
              wordBreak: "break-all",
            }}
          >
            <span style={{ color: muted }}>Wallet</span>
            <span>{disclosed.address}</span>
          </div>
        )}
        {disclosed.signature && (
          <div
            style={{
              display: "flex",
              gap: 12,
              flexWrap: "wrap",
              fontSize: 23,
              wordBreak: "break-all",
            }}
          >
            <span style={{ color: muted }}>Transaction</span>
            <span>{disclosed.signature}</span>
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
                    ? 18
                    : note.length > 250
                      ? 22
                      : 27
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
            justifyContent: "space-between",
            alignItems: "center",
            width: "100%",
            marginTop: "auto",
            paddingTop: 8,
            color: muted,
            fontSize: compact ? 25 : 30,
          }}
        >
          {market ? (
            <>
              <span>Powered by CoinGecko API</span>
              <span>coingecko.com/en/api</span>
            </>
          ) : (
            <>
              <span>ColdFeet</span>
              <span>Decision receipt</span>
            </>
          )}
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
  const wit = marketReaction(market.change, market.timing);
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
        gap: compact ? 2 : 8,
        background: "#e4ebeb",
        borderRadius: 14,
        padding: compact ? "8px 16px" : "22px 26px",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: compact ? "row" : "column",
          flexWrap: compact ? "wrap" : "nowrap",
          alignItems: compact ? "center" : "flex-start",
          gap: compact ? 10 : 0,
          fontSize: compact ? 25 : 34,
        }}
      >
        Tracked pool price
        <span
          style={{
            fontFamily: "IBM Plex Mono",
            fontSize: compact
              ? market.change === null
                ? 28
                : 42
              : market.change === null
                ? 48
                : 76,
          }}
        >
          {changeLabel(market.change)}
        </span>
      </div>
      {wit && (
        <div
          style={{
            fontFamily: "Space Grotesk",
            fontSize: compact ? 23 : 32,
          }}
        >
          {wit}
        </div>
      )}
      {!compact && market.chart && (
        <>
          <ReceiptSparkline chart={market.chart} />
          {market.chart.summary && (
            <div style={{ color: ink, fontSize: 27 }}>
              {market.chart.summary}
            </div>
          )}
        </>
      )}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 14,
          color: muted,
          fontSize: compact ? 23 : 32,
          overflowWrap: "break-word",
        }}
      >
        <span>{timingLabels[market.timing]}</span>
        <span>{freshness}</span>
      </div>
      <div
        style={{
          color: muted,
          fontFamily: "IBM Plex Mono",
          fontSize: compact ? 22 : 29,
          overflowWrap: "break-word",
        }}
      >
        {marketInterval}
      </div>
      {!expiry?.fetchedAt && (
        <div style={{ color: muted, fontSize: compact ? 24 : 30 }}>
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
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            color: muted,
            fontSize: compact ? 25 : 33,
          }}
        >
          <span>Before opening</span>
          <span style={{ color: ink }}>
            {reflectionLabels[data.side][data.reflection]}
          </span>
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
