import type {
  Asset,
  ChartResult,
  Duration,
  MarketAttempt,
  MarketResult,
} from "./tickets";

export type ReasonCount = { reason: string; count: number };

export type IceboxView = Asset & {
  shareId: string;
  duration: Duration;
  startsAt: string;
  deadline: string;
  serverNow: string;
  start: MarketAttempt;
  participantCount: number;
  reasonSummary: ReasonCount[] | null;
  result: MarketResult | null;
  chart: ChartResult;
};
