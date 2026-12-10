import { expect, it } from "vitest";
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
