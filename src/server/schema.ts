import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import {
  adherenceChoices,
  finalChoices,
  reflectionChoices,
  reportChoices,
  sides,
  type CandleSeries,
  type Duration,
  type SearchAsset,
} from "@/lib/tickets";

import {
  evidenceOutcomes,
  type EvidenceCorrection,
  type EvidenceScan,
} from "@/lib/wallet-evidence";
import type { WalletScanProgress } from "./wallet-scan";

export const app = pgSchema("coldfeet");
const time = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "string" });

export const intent = app.enum("intent", sides);
export const poolSide = app.enum("pool_side", ["base", "quote"]);
export const phase = app.enum("phase", ["start", "expiry"]);
export const freshness = app.enum("freshness", ["fresh", "stale", "unknown"]);
export const timing = app.enum("timing", [
  "on_time",
  "late",
  "missing",
  "failed",
]);
export const activity = app.enum("activity", ["active", "inactive", "unknown"]);
export const beforeReveal = app.enum("before_reveal", reflectionChoices);
export const finalDecision = app.enum("final_decision", finalChoices);
export const adherence = app.enum("adherence", adherenceChoices);
export const reportedAction = app.enum("reported_action", reportChoices);
export const evidenceOutcome = app.enum("evidence_outcome", evidenceOutcomes);
export const jobKind = app.enum("job_kind", ["expiry", "chart"]);
export const jobState = app.enum("job_state", [
  "pending",
  "leased",
  "complete",
]);

export const actors = app.table("actors", {
  id: uuid().primaryKey().defaultRandom(),
  lastActiveAt: time("last_active_at").notNull().defaultNow(),
});

export const sessions = app.table(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    expiresAt: time("expires_at").notNull(),
    lastUsedAt: time("last_used_at").notNull().defaultNow(),
  },
  (t) => [index().on(t.actorId), index().on(t.expiresAt)],
);

export const cooldowns = app.table(
  "cooldowns",
  {
    id: uuid().primaryKey().defaultRandom(),
    mint: text().notNull(),
    pool: text().notNull(),
    poolSide: poolSide("pool_side").notNull(),
    name: text().notNull(),
    symbol: text().notNull(),
    venue: text(),
    poolCreatedAt: time("pool_created_at"),
    duration: integer().$type<Duration>().notNull().default(300),
    startsAt: time("starts_at").notNull(),
    deadline: time("deadline").notNull(),
  },
  (t) => [
    index().on(t.deadline),
    check(
      "supported_window",
      sql`${t.duration} in (300, 900, 3600, 86400)
        and ${t.deadline} = ${t.startsAt} + ${t.duration} * interval '1 second'`,
    ),
  ],
);

export const participations = app.table(
  "participations",
  {
    id: uuid().primaryKey().defaultRandom(),
    cooldownId: uuid("cooldown_id")
      .notNull()
      .references(() => cooldowns.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    joinedAt: time("joined_at").notNull(),
    side: intent().notNull(),
    reason: text().notNull(),
    note: text(),
    amount: numeric(),
    monitoredAddress: text("monitored_address"),
    endedEarlyAt: time("ended_early_at"),
  },
  (t) => [
    unique().on(t.cooldownId, t.actorId),
    index().on(t.actorId, t.joinedAt, t.id),
    check(
      "valid_intended_amount",
      sql`${t.amount} > 0 and ${t.amount} < 1000000000`,
    ),
    check(
      "valid_monitored_address",
      sql`${t.monitoredAddress} ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'`,
    ),
    check("valid_early_end", sql`${t.endedEarlyAt} >= ${t.joinedAt}`),
  ],
);

export const observations = app.table(
  "observations",
  {
    id: uuid().primaryKey().defaultRandom(),
    cooldownId: uuid("cooldown_id")
      .notNull()
      .references(() => cooldowns.id, { onDelete: "cascade" }),
    phase: phase().notNull(),
    attempt: integer().notNull(),
    requestedAt: time("requested_at").notNull(),
    fetchedAt: time("fetched_at"),
    providerAt: time("provider_at"),
    freshness: freshness().notNull(),
    price: numeric(),
    reserve: numeric(),
    activity: activity().notNull(),
    cacheControl: text("cache_control"),
    cacheAgeSeconds: integer("cache_age_seconds"),
    errorCode: text("error_code"),
  },
  (t) => [
    unique().on(t.cooldownId, t.phase, t.attempt),
    unique().on(t.cooldownId, t.id),
    check(
      "observation_attempt_range",
      sql`(${t.phase} = 'start' AND ${t.attempt} = 0) OR (${t.phase} = 'expiry' AND ${t.attempt} BETWEEN 1 AND 5)`,
    ),
    check("valid_observation_price", sql`${t.price} > 0 OR ${t.price} IS NULL`),
    check(
      "valid_observation_reserve",
      sql`${t.reserve} >= 0 OR ${t.reserve} IS NULL`,
    ),
  ],
);

export const resolutions = app.table(
  "resolutions",
  {
    cooldownId: uuid("cooldown_id")
      .primaryKey()
      .references(() => cooldowns.id, { onDelete: "cascade" }),
    observationId: uuid("observation_id"),
    timing: timing().notNull(),
    change: numeric(),
    reserveChange: numeric("reserve_change"),
  },
  (t) => [
    foreignKey({
      columns: [t.cooldownId, t.observationId],
      foreignColumns: [observations.cooldownId, observations.id],
    }),
  ],
);

export const decisions = app.table(
  "decisions",
  {
    participationId: uuid("participation_id")
      .primaryKey()
      .references(() => participations.id, { onDelete: "cascade" }),
    reflection: beforeReveal(),
    revealedAt: time("revealed_at"),
    final: finalDecision(),
    adherence: adherence(),
    reportedAction: reportedAction("reported_action"),
    reportedAt: time("reported_at"),
  },
  (t) => [
    check(
      "reflection_pair",
      sql`(${t.reflection} is null) = (${t.revealedAt} is null)`,
    ),
    check(
      "final_requires_reveal",
      sql`${t.final} is null or ${t.revealedAt} is not null`,
    ),
    check(
      "reported_trade_pair",
      sql`(${t.reportedAction} is null) = (${t.reportedAt} is null)`,
    ),
  ],
);

export const charts = app.table("charts", {
  cooldownId: uuid("cooldown_id")
    .primaryKey()
    .references(() => cooldowns.id, { onDelete: "cascade" }),
  series: jsonb().$type<CandleSeries>(),
});

export const jobs = app.table(
  "jobs",
  {
    cooldownId: uuid("cooldown_id")
      .notNull()
      .references(() => cooldowns.id, { onDelete: "cascade" }),
    kind: jobKind().notNull().default("expiry"),
    runAt: time("run_at").notNull(),
    state: jobState().notNull().default("pending"),
    attempts: integer().notNull().default(0),
    firstFailedAt: time("first_failed_at"),
    leaseToken: uuid("lease_token"),
    leaseUntil: time("lease_until"),
    lastError: text("last_error"),
  },
  (t) => [
    primaryKey({ columns: [t.cooldownId, t.kind] }),
    index("jobs_pending")
      .on(t.runAt)
      .where(sql`${t.state} = 'pending'`),
    index("jobs_leased")
      .on(t.leaseUntil)
      .where(sql`${t.state} = 'leased'`),
    check(
      "job_lease_state",
      sql`(${t.state} = 'leased' AND ${t.leaseToken} IS NOT NULL AND ${t.leaseUntil} IS NOT NULL)
      OR (${t.state} <> 'leased' AND ${t.leaseToken} IS NULL AND ${t.leaseUntil} IS NULL)`,
    ),
  ],
);

export const walletJobs = app.table(
  "wallet_jobs",
  {
    participationId: uuid("participation_id")
      .notNull()
      .references(() => participations.id, { onDelete: "cascade" }),
    sequence: integer().notNull(),
    runAt: time("run_at").notNull(),
    state: jobState().notNull().default("pending"),
    leaseToken: uuid("lease_token"),
    leaseUntil: time("lease_until"),
    interruptions: integer().notNull().default(0),
    progress: jsonb().$type<WalletScanProgress>(),
  },
  (t) => [
    primaryKey({ columns: [t.participationId, t.sequence] }),
    index("wallet_jobs_pending")
      .on(t.runAt)
      .where(sql`${t.state} = 'pending'`),
    index("wallet_jobs_leased")
      .on(t.leaseUntil)
      .where(sql`${t.state} = 'leased'`),
    check("wallet_job_sequence", sql`${t.sequence} between 1 and 3`),
    check(
      "wallet_job_lease_state",
      sql`(${t.state} = 'leased' and ${t.leaseToken} is not null and ${t.leaseUntil} is not null)
      or (${t.state} <> 'leased' and ${t.leaseToken} is null and ${t.leaseUntil} is null)`,
    ),
  ],
);

export const evidenceChecks = app.table(
  "evidence_checks",
  {
    participationId: uuid("participation_id")
      .notNull()
      .references(() => participations.id, { onDelete: "cascade" }),
    sequence: integer().notNull(),
    address: text().notNull(),
    side: intent().notNull(),
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    checkedAt: time("checked_at").notNull().defaultNow(),
    outcome: evidenceOutcome().notNull(),
    effectiveOutcome: evidenceOutcome("effective_outcome").notNull(),
    correction: text().$type<EvidenceCorrection>(),
    scan: jsonb().$type<EvidenceScan>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.participationId, t.sequence] }),
    check("evidence_check_sequence", sql`${t.sequence} between 1 and 3`),
    check("evidence_check_interval", sql`${t.startsAt} <= ${t.endsAt}`),
    check(
      "evidence_check_correction",
      sql`${t.correction} in ('found_on_recheck', 'index_changed')`,
    ),
  ],
);

export const freezeRequests = app.table(
  "freeze_requests",
  {
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    key: uuid().notNull(),
    requestHash: text("request_hash").notNull(),
    participationId: uuid("participation_id")
      .notNull()
      .references(() => participations.id, { onDelete: "cascade" }),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.actorId, t.key] }),
    index().on(t.participationId),
  ],
);

export const rateBuckets = app.table(
  "rate_buckets",
  {
    scope: text().notNull(),
    key: text().notNull(),
    minute: integer().notNull(),
    count: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.key, t.minute] }),
    index().on(t.minute),
  ],
);

export const marketCache = app.table("market_cache", {
  key: text().primaryKey(),
  assets: jsonb().$type<SearchAsset[]>().notNull(),
  expiresAt: time("expires_at").notNull(),
});
