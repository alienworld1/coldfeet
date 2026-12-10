"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CandleSeries, MarketAttempt } from "@/lib/tickets";
import { money } from "@/lib/format";

function chartTime(timestamp: number) {
  return new Intl.DateTimeFormat("en", {
    hour: "numeric",
    minute: "2-digit",
  }).format(timestamp);
}

export function PriceChart({
  series,
  start,
  expiry,
  startsAt,
  deadline,
}: {
  series: CandleSeries;
  start: MarketAttempt;
  expiry: MarketAttempt | null;
  startsAt: string;
  deadline: string;
}) {
  const interval = series.intervalMinutes * 60_000;
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(deadline);
  const first = Math.ceil(startMs / interval) * interval;
  const candles = new Map(
    series.candles.map((candle) => [candle.startsAtMs, candle.close]),
  );
  const points = Array.from({ length: series.expected }, (_, index) => {
    const startsAt = first + index * interval;
    const close = candles.get(startsAt);
    return { time: startsAt + interval, close: close ? Number(close) : null };
  });

  const snapshots = [
    { label: "Start", observation: start },
    { label: "Expiry", observation: expiry },
  ].flatMap(({ label, observation }) =>
    observation?.fetchedAt &&
    observation.price &&
    observation.freshness !== "stale"
      ? [
          {
            label,
            time: Date.parse(observation.fetchedAt),
            price: Number(observation.price),
          },
        ]
      : [],
  );
  const domain: [number, number] = [
    Math.min(startMs, ...snapshots.map(({ time }) => time)),
    Math.max(endMs, ...snapshots.map(({ time }) => time)),
  ];

  return (
    <figure className="min-w-0">
      <div className="h-[205px]">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart
            data={points}
            accessibilityLayer
            aria-label="USD candle closes over the planned cooldown"
            margin={{ top: 12, right: 10, bottom: 0, left: 0 }}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="time"
              type="number"
              domain={domain}
              tickCount={3}
              minTickGap={28}
              tickFormatter={chartTime}
              tick={{ fill: "var(--muted)", fontSize: 11 }}
            />
            <YAxis
              width={69}
              domain={["auto", "auto"]}
              tickFormatter={(value) => money(String(value))}
              tick={{ fill: "var(--muted)", fontSize: 10 }}
            />
            <Tooltip
              filterNull={false}
              labelFormatter={(label) =>
                typeof label === "number"
                  ? `${chartTime(label - interval)} to ${chartTime(label)}`
                  : ""
              }
              formatter={(value) => [
                value == null ? "No candle" : money(String(value)),
                "Close",
              ]}
              contentStyle={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--foreground)",
                borderRadius: "8px",
                fontSize: "12px",
                boxShadow:
                  "0 6px 16px color-mix(in srgb, var(--foreground) 12%, transparent)",
              }}
              itemStyle={{ color: "var(--foreground)" }}
            />
            {start.price && (
              <ReferenceLine
                y={Number(start.price)}
                stroke="var(--control-border)"
                strokeDasharray="4 4"
                ifOverflow="extendDomain"
              />
            )}
            <Line
              type="linear"
              dataKey="close"
              connectNulls={false}
              isAnimationActive={false}
              stroke="var(--focus)"
              strokeWidth={2}
              dot={{ r: 2, fill: "var(--focus)" }}
            />
            {snapshots.map((point) => (
              <ReferenceDot
                key={point.label}
                x={point.time}
                y={point.price}
                r={4}
                ifOverflow="extendDomain"
                fill="var(--surface)"
                stroke="var(--focus)"
                strokeWidth={2}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="time-detail mt-1">
        Line shows candle closes. Open circles mark sampled prices.
      </figcaption>
    </figure>
  );
}
