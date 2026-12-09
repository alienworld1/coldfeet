CREATE SCHEMA "coldfeet";
--> statement-breakpoint
CREATE TYPE "coldfeet"."activity" AS ENUM('active', 'inactive', 'unknown');--> statement-breakpoint
CREATE TYPE "coldfeet"."before_reveal" AS ENUM('pass', 'thinking', 'proceed', 'skip');--> statement-breakpoint
CREATE TYPE "coldfeet"."freshness" AS ENUM('fresh', 'stale', 'unknown');--> statement-breakpoint
CREATE TYPE "coldfeet"."intent" AS ENUM('buy', 'sell');--> statement-breakpoint
CREATE TYPE "coldfeet"."job_state" AS ENUM('pending', 'leased', 'complete');--> statement-breakpoint
CREATE TYPE "coldfeet"."phase" AS ENUM('start', 'expiry');--> statement-breakpoint
CREATE TYPE "coldfeet"."pool_side" AS ENUM('base', 'quote');--> statement-breakpoint
CREATE TYPE "coldfeet"."timing" AS ENUM('on_time', 'late', 'missing', 'failed');--> statement-breakpoint
CREATE TABLE "coldfeet"."actors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."cooldowns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mint" text NOT NULL,
	"pool" text NOT NULL,
	"pool_side" "coldfeet"."pool_side" NOT NULL,
	"name" text NOT NULL,
	"symbol" text NOT NULL,
	"venue" text,
	"pool_created_at" timestamp with time zone,
	"starts_at" timestamp with time zone NOT NULL,
	"deadline" timestamp with time zone NOT NULL,
	CONSTRAINT "five_minute_window" CHECK ("coldfeet"."cooldowns"."deadline" = "coldfeet"."cooldowns"."starts_at" + interval '5 minutes')
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."decisions" (
	"participation_id" uuid PRIMARY KEY NOT NULL,
	"reflection" "coldfeet"."before_reveal" NOT NULL,
	"revealed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."freeze_requests" (
	"actor_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"participation_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "freeze_requests_actor_id_key_pk" PRIMARY KEY("actor_id","key")
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."jobs" (
	"cooldown_id" uuid PRIMARY KEY NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"state" "coldfeet"."job_state" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"first_failed_at" timestamp with time zone,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"last_error" text,
	CONSTRAINT "job_lease_state" CHECK (("coldfeet"."jobs"."state" = 'leased' AND "coldfeet"."jobs"."lease_token" IS NOT NULL AND "coldfeet"."jobs"."lease_until" IS NOT NULL)
      OR ("coldfeet"."jobs"."state" <> 'leased' AND "coldfeet"."jobs"."lease_token" IS NULL AND "coldfeet"."jobs"."lease_until" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."market_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"assets" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cooldown_id" uuid NOT NULL,
	"phase" "coldfeet"."phase" NOT NULL,
	"attempt" integer NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"fetched_at" timestamp with time zone,
	"provider_at" timestamp with time zone,
	"freshness" "coldfeet"."freshness" NOT NULL,
	"price" numeric,
	"reserve" numeric,
	"activity" "coldfeet"."activity" NOT NULL,
	"cache_control" text,
	"cache_age_seconds" integer,
	"error_code" text,
	CONSTRAINT "observations_cooldown_id_phase_attempt_unique" UNIQUE("cooldown_id","phase","attempt"),
	CONSTRAINT "observations_cooldown_id_id_unique" UNIQUE("cooldown_id","id"),
	CONSTRAINT "observation_attempt_range" CHECK (("coldfeet"."observations"."phase" = 'start' AND "coldfeet"."observations"."attempt" = 0) OR ("coldfeet"."observations"."phase" = 'expiry' AND "coldfeet"."observations"."attempt" BETWEEN 1 AND 5)),
	CONSTRAINT "valid_observation_price" CHECK ("coldfeet"."observations"."price" > 0 OR "coldfeet"."observations"."price" IS NULL),
	CONSTRAINT "valid_observation_reserve" CHECK ("coldfeet"."observations"."reserve" >= 0 OR "coldfeet"."observations"."reserve" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."participations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cooldown_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"side" "coldfeet"."intent" NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	CONSTRAINT "participations_cooldown_id_actor_id_unique" UNIQUE("cooldown_id","actor_id")
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."rate_buckets" (
	"scope" text NOT NULL,
	"key" text NOT NULL,
	"minute" integer NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "rate_buckets_scope_key_minute_pk" PRIMARY KEY("scope","key","minute")
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."resolutions" (
	"cooldown_id" uuid PRIMARY KEY NOT NULL,
	"observation_id" uuid,
	"timing" "coldfeet"."timing" NOT NULL,
	"change" numeric,
	"reserve_change" numeric
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ADD CONSTRAINT "decisions_participation_id_participations_id_fk" FOREIGN KEY ("participation_id") REFERENCES "coldfeet"."participations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."freeze_requests" ADD CONSTRAINT "freeze_requests_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "coldfeet"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."freeze_requests" ADD CONSTRAINT "freeze_requests_participation_id_participations_id_fk" FOREIGN KEY ("participation_id") REFERENCES "coldfeet"."participations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."jobs" ADD CONSTRAINT "jobs_cooldown_id_cooldowns_id_fk" FOREIGN KEY ("cooldown_id") REFERENCES "coldfeet"."cooldowns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."observations" ADD CONSTRAINT "observations_cooldown_id_cooldowns_id_fk" FOREIGN KEY ("cooldown_id") REFERENCES "coldfeet"."cooldowns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD CONSTRAINT "participations_cooldown_id_cooldowns_id_fk" FOREIGN KEY ("cooldown_id") REFERENCES "coldfeet"."cooldowns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD CONSTRAINT "participations_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "coldfeet"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."resolutions" ADD CONSTRAINT "resolutions_cooldown_id_cooldowns_id_fk" FOREIGN KEY ("cooldown_id") REFERENCES "coldfeet"."cooldowns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."resolutions" ADD CONSTRAINT "resolutions_cooldown_id_observation_id_observations_cooldown_id_id_fk" FOREIGN KEY ("cooldown_id","observation_id") REFERENCES "coldfeet"."observations"("cooldown_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."sessions" ADD CONSTRAINT "sessions_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "coldfeet"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cooldowns_deadline_index" ON "coldfeet"."cooldowns" USING btree ("deadline");--> statement-breakpoint
CREATE INDEX "freeze_requests_participation_id_index" ON "coldfeet"."freeze_requests" USING btree ("participation_id");--> statement-breakpoint
CREATE INDEX "jobs_pending" ON "coldfeet"."jobs" USING btree ("run_at") WHERE "coldfeet"."jobs"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "jobs_leased" ON "coldfeet"."jobs" USING btree ("lease_until") WHERE "coldfeet"."jobs"."state" = 'leased';--> statement-breakpoint
CREATE INDEX "participations_actor_id_joined_at_index" ON "coldfeet"."participations" USING btree ("actor_id","joined_at");--> statement-breakpoint
CREATE INDEX "rate_buckets_minute_index" ON "coldfeet"."rate_buckets" USING btree ("minute");--> statement-breakpoint
CREATE INDEX "sessions_actor_id_index" ON "coldfeet"."sessions" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_index" ON "coldfeet"."sessions" USING btree ("expires_at");