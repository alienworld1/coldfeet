import { expect, it } from "vitest";
import { formatTextSummary } from "@/lib/sharing";
import type { MarketAttempt, TicketView } from "@/lib/tickets";
import { receiptData } from "@/server/receipt/receipt-data";
import {
  renderReceipt,
  renderReceiptSvg,
} from "@/server/receipt/render-receipt";
import type { ReceiptInput } from "@/server/sharing-input";
import historical from "./fixtures/solana-swaps.json";

const none = { note: false, amount: false, address: false, signature: false };
const start: MarketAttempt = {
  requestedAt: "2026-12-10T12:00:00Z",
  fetchedAt: "2026-12-10T12:00:00Z",
  providerAt: null,
  freshness: "unknown",
  price: "100",
  reserve: "20000",
  activity: "unknown",
  cacheControl: null,
  cacheAgeSeconds: null,
};
const address = historical[0].address;
const signature = historical[0].rpc.transaction.signatures[0];
const note = "Private note " + "W".repeat(488);
const ticket: Extract<TicketView, { state: "opened" }> = {
  state: "opened",
  id: "private owner ticket ID",
  side: "buy",
  reason: "It's pumping.",
  note,
  amount: "412.73",
  name: "Very long token name " + "W".repeat(99),
  symbol: "TEST".repeat(8),
  mint: "So11111111111111111111111111111111111111112",
  pool: "11111111111111111111111111111111",
  poolSide: "base",
  poolCreatedAt: null,
  venue: null,
  duration: 300,
  startsAt: start.requestedAt,
  deadline: "2026-12-10T12:05:00Z",
  serverNow: "2026-12-10T12:08:00Z",
  start,
  endedEarlyAt: null,
  adherence: "caved",
  reportedAction: null,
  reportedAt: null,
  reflection: "skip",
  final: "pass",
  chart: { status: "failed" },
  result: {
    timing: "late",
    expiry: { ...start, fetchedAt: "2026-12-10T12:06:25Z" },
    change: "-5.12",
    reserveChange: null,
  },
  evidence: {
    status: "checking",
    address,
    startsAt: start.requestedAt,
    endsAt: "2026-12-10T12:05:00Z",
    recheckAt: null,
    history: [],
  },
};

function pngChunks(png: Buffer) {
  const chunks = [];
  for (let position = 8; position < png.length;) {
    chunks.push(png.toString("ascii", position + 4, position + 8));
    position += png.readUInt32BE(position) + 12;
  }
  return chunks;
}

function svgText(svg: string) {
  return [...svg.matchAll(/<text[^>]*>(.*?)<\/text>/gs)]
    .map((match) => match[1])
    .join("");
}

const standard: ReceiptInput = { kind: "standard", fields: none };

it("renders the receipt with actual source times, attribution, no hidden text or PNG metadata", async () => {
  const data = receiptData(ticket, standard);
  expect(data.disclosed).toEqual({});
  const text = svgText(await renderReceiptSvg(data, false));
  expect(text).toContain("Sampled after the deadline");
  expect(text).toContain("12:06:25");
  expect(text).toContain("Powered by CoinGecko API");
  expect(text).not.toContain("Private note");
  expect(text).not.toContain("412.73");
  expect(text).not.toContain(address);
  expect(text).not.toContain("private owner ticket ID");
  const png = await renderReceipt(data);
  expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
  expect(png.readUInt32BE(16)).toBe(1080);
  expect(png.readUInt32BE(20)).toBe(1350);
  expect(
    pngChunks(png).every((chunk) => ["IHDR", "IDAT", "IEND"].includes(chunk)),
  ).toBe(true);
});

it("labels self-report without inventing timing and keeps each field opt-in independent", async () => {
  const data = receiptData(ticket, {
    kind: "confession",
    fields: { ...none, amount: true },
  });
  expect(data.confession).toEqual({
    reported: true,
    walletMatch: false,
    elapsed: null,
  });
  expect(data.disclosed).toEqual({ amount: "412.73" });
  const text = svgText(await renderReceiptSvg(data, false));
  expect(text).toContain("Reported an early trade");
  expect(text).not.toContain("after joining");
  expect(() =>
    receiptData(
      { ...ticket, adherence: null },
      { kind: "confession", fields: none },
    ),
  ).toThrow("reported or attributed");
});

it("times an attributed historical fixture from the actual late join and fits the maximum private text", async () => {
  const data = receiptData(
    {
      ...ticket,
      icebox: {
        shareId: "private icebox",
        shareReason: false,
        joinedAt: "2026-12-10T12:01:00Z",
      },
      evidence: {
        status: "found",
        address,
        startsAt: "2026-12-10T12:01:00Z",
        endsAt: ticket.deadline,
        recheckAt: null,
        history: [
          {
            sequence: 1,
            checkedAt: ticket.serverNow,
            outcome: "found",
            correction: null,
            firstQueriedAt: null,
            pages: 1,
            reachedEnd: false,
            candidates: 1,
            transactionsChecked: 1,
            issues: [],
            matches: [
              {
                signature,
                blockAt: "2026-12-10T12:02:10Z",
                basis: "finalized_swap",
              },
            ],
          },
        ],
      },
    },
    {
      kind: "confession",
      fields: { note: true, amount: true, address: true, signature: true },
    },
  );
  expect(data.confession?.elapsed).toBe(70);
  expect(data.disclosed).toEqual({
    note,
    amount: ticket.amount,
    address,
    signature,
  });
  const svg = await renderReceiptSvg(data, false);
  const text = svgText(svg);
  expect(text).toContain("Asked for 5m. Lasted 01:10.");
  expect(text).toContain("01:10 after joining");
  expect(text).toContain("Early purchase found in monitored wallet");
  expect(text).not.toContain("first trade");
  const textBaselines = [...svg.matchAll(/<text[^>]+ y="([\d.]+)"/g)].map(
    (match) => Number(match[1]),
  );
  expect(textBaselines.length).toBeGreaterThan(20);
  expect(Math.max(...textBaselines)).toBeLessThanOrEqual(1350 - 72 - 20);
  expect(
    pngChunks(await renderReceipt(data)).every((chunk) =>
      ["IHDR", "IDAT", "IEND"].includes(chunk),
    ),
  ).toBe(true);
});

it("renders a decision-only receipt without CoinGecko data even on early-ended tickets", async () => {
  const earlyTicket: Extract<TicketView, { state: "opened" }> = {
    ...ticket,
    endedEarlyAt: "2026-12-10T12:03:48Z",
    serverNow: "2026-12-10T12:03:50Z",
    reflection: "pass",
    final: "pass",
    result: null,
    chart: { status: "pending" },
  };
  const data = receiptData(earlyTicket, standard, false);
  expect(data.market).toBeNull();
  expect(data.endedEarlySeconds).toBe(228);
  expect(data.disclosed).toEqual({});

  const svg = await renderReceiptSvg(data, false);
  const text = svgText(svg);
  expect(text).toContain("Ended wait after 03:48");
  expect(text).toContain("Before opening");
  expect(text).toContain("Decision");
  expect(text).toContain("ColdFeet");
  expect(text).toContain("Decision receipt");
  expect(text).not.toContain("Powered by CoinGecko");
  expect(text).not.toContain("coingecko.com");
  expect(text).not.toContain("-5.12");
  expect(text).not.toContain("Sampled after the deadline");
  expect(text).not.toContain("Tracked pool price");
  expect(text).not.toContain("Private note");
  expect(text).not.toContain("412.73");
  expect(text).not.toContain(address);

  const png = await renderReceipt(data);
  expect(png.readUInt32BE(16)).toBe(1080);
  expect(png.readUInt32BE(20)).toBe(1350);
  expect(
    pngChunks(png).every((chunk) => ["IHDR", "IDAT", "IEND"].includes(chunk)),
  ).toBe(true);
});

it("renders a decision-only confession receipt with maximum disclosures within bounds", async () => {
  const withWallet: Extract<TicketView, { state: "opened" }> = {
    ...ticket,
    icebox: {
      shareId: "private icebox",
      shareReason: false,
      joinedAt: "2026-12-10T12:01:00Z",
    },
    evidence: {
      status: "found",
      address,
      startsAt: "2026-12-10T12:01:00Z",
      endsAt: ticket.deadline,
      recheckAt: null,
      history: [
        {
          sequence: 1,
          checkedAt: ticket.serverNow,
          outcome: "found",
          correction: null,
          firstQueriedAt: null,
          pages: 1,
          reachedEnd: false,
          candidates: 1,
          transactionsChecked: 1,
          issues: [],
          matches: [
            {
              signature,
              blockAt: "2026-12-10T12:02:10Z",
              basis: "finalized_swap",
            },
          ],
        },
      ],
    },
  };
  const data = receiptData(
    withWallet,
    {
      kind: "confession",
      fields: { note: true, amount: true, address: true, signature: true },
    },
    false,
  );
  expect(data.market).toBeNull();
  expect(data.confession?.elapsed).toBe(70);

  const svg = await renderReceiptSvg(data, false);
  const text = svgText(svg);
  expect(text).toContain("Asked for 5m. Lasted 01:10.");
  expect(text).toContain("01:10 after joining");
  expect(text).toContain("Early purchase found in monitored wallet");
  expect(text).toContain("Decision receipt");
  expect(text).not.toContain("CoinGecko");
  expect(text).not.toContain("-5.12");

  const textBaselines = [...svg.matchAll(/<text[^>]+ y="([\d.]+)"/g)].map(
    (match) => Number(match[1]),
  );
  expect(textBaselines.length).toBeGreaterThan(20);
  expect(Math.max(...textBaselines)).toBeLessThanOrEqual(1350 - 72 - 20);
  expect(
    pngChunks(await renderReceipt(data)).every((chunk) =>
      ["IHDR", "IDAT", "IEND"].includes(chunk),
    ),
  ).toBe(true);
});

it("formats plaintext summaries with privacy defaults and optional market exclusion", () => {
  const hidden = formatTextSummary(ticket, {
    fields: none,
    kind: "standard",
    includeMarket: false,
  });
  expect(hidden).toContain("ColdFeet ticket");
  expect(hidden).toContain("Almost bought: It's pumping.");
  expect(hidden).toContain("Decision: Pass");
  expect(hidden).not.toContain("Private note");
  expect(hidden).not.toContain("412.73");
  expect(hidden).not.toContain(address);
  expect(hidden).not.toContain("-5.12");
  expect(hidden).not.toContain("CoinGecko");

  const withMarket = formatTextSummary(ticket, {
    fields: { ...none, amount: true, note: true },
    kind: "confession",
    includeMarket: true,
  });
  expect(withMarket).toContain("ColdFeet confession");
  expect(withMarket).toContain("Reported an early trade");
  expect(withMarket).toContain("Tracked pool price: -5.12% (CoinGecko API)");
  expect(withMarket).toContain("Intended amount: $412.73");
  expect(withMarket).toContain("Note: Private note");
});

it("renders a gap-aware Rollercoaster sparkline and dry-wit reaction inside standard receipts", async () => {
  const charted: Extract<TicketView, { state: "opened" }> = {
    ...ticket,
    name: "Solana",
    symbol: "SOL",
    adherence: "held",
    final: "pass",
    result: {
      timing: "on_time",
      expiry: {
        ...start,
        price: "108",
        fetchedAt: "2026-12-10T12:05:05Z",
      },
      change: "8",
      reserveChange: null,
    },
    chart: {
      status: "ready",
      series: {
        intervalMinutes: 1,
        expected: 5,
        fetchedAt: "2026-12-10T12:05:25Z",
        candles: [
          {
            startsAtMs: Date.parse("2026-12-10T12:00:00Z"),
            high: "102",
            low: "99",
            close: "101",
          },
          {
            startsAtMs: Date.parse("2026-12-10T12:01:00Z"),
            high: "104",
            low: "100",
            close: "103",
          },
          {
            startsAtMs: Date.parse("2026-12-10T12:03:00Z"),
            high: "109",
            low: "104",
            close: "108",
          },
          {
            startsAtMs: Date.parse("2026-12-10T12:04:00Z"),
            high: "109.5",
            low: "107",
            close: "108.5",
          },
        ],
        extrema: {
          high: {
            startsAtMs: Date.parse("2026-12-10T12:04:00Z"),
            high: "109.5",
            low: "107",
            close: "108.5",
          },
          low: {
            startsAtMs: Date.parse("2026-12-10T12:00:00Z"),
            high: "102",
            low: "99",
            close: "101",
          },
        },
      },
    },
  };
  const data = receiptData(charted, standard, true);
  expect(data.market?.chart?.summary).toBe(
    "Swung 10.61% from its observed low up to its high.",
  );

  const svg = await renderReceiptSvg(data, false);
  const text = svgText(svg);
  expect(text).toContain("Yeah, it mooned.");
  expect(text).toContain("Swung 10.61% from its observed low up to its high.");
  expect(text).toContain("Powered by CoinGecko API");
  expect(text).not.toContain("Private note");
  expect(text).not.toContain("412.73");
  expect(text).not.toContain(address);
  // Satori serializes nested SVGs into data:image/svg+xml images; decode those URIs to inspect the chart paths.
  const embeddedSvgs = [
    ...svg.matchAll(/data:image\/svg\+xml;(utf8|base64),([^"']+)/g),
  ].map(([, encoding, body]) =>
    encoding === "base64"
      ? Buffer.from(body, "base64").toString("utf8")
      : decodeURIComponent(body),
  );
  const combined = embeddedSvgs.join("\n") || svg;
  expect(combined.match(/stroke="#205ca1"/g)?.length).toBeGreaterThanOrEqual(4);
  expect(combined.match(/<path[^>]*stroke="#205ca1"/g)).toHaveLength(2);

  const png = await renderReceipt(data);
  expect(png.readUInt32BE(16)).toBe(1080);
  expect(png.readUInt32BE(20)).toBe(1350);
  expect(
    pngChunks(png).every((chunk) => ["IHDR", "IDAT", "IEND"].includes(chunk)),
  ).toBe(true);
});
