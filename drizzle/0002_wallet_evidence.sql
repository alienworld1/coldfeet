CREATE TYPE "coldfeet"."evidence_outcome" AS ENUM('found', 'none_found', 'inconclusive');--> statement-breakpoint
CREATE TABLE "coldfeet"."evidence_checks" (
	"participation_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"address" text NOT NULL,
	"side" "coldfeet"."intent" NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" "coldfeet"."evidence_outcome" NOT NULL,
	"effective_outcome" "coldfeet"."evidence_outcome" NOT NULL,
	"correction" text,
	"scan" jsonb NOT NULL,
	CONSTRAINT "evidence_checks_participation_id_sequence_pk" PRIMARY KEY("participation_id","sequence"),
	CONSTRAINT "evidence_check_sequence" CHECK ("coldfeet"."evidence_checks"."sequence" between 1 and 3),
	CONSTRAINT "evidence_check_interval" CHECK ("coldfeet"."evidence_checks"."starts_at" <= "coldfeet"."evidence_checks"."ends_at"),
	CONSTRAINT "evidence_check_correction" CHECK ("coldfeet"."evidence_checks"."correction" in ('found_on_recheck', 'index_changed'))
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."wallet_jobs" (
	"participation_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"state" "coldfeet"."job_state" DEFAULT 'pending' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"interruptions" integer DEFAULT 0 NOT NULL,
	"progress" jsonb,
	CONSTRAINT "wallet_jobs_participation_id_sequence_pk" PRIMARY KEY("participation_id","sequence"),
	CONSTRAINT "wallet_job_sequence" CHECK ("coldfeet"."wallet_jobs"."sequence" between 1 and 3),
	CONSTRAINT "wallet_job_lease_state" CHECK (("coldfeet"."wallet_jobs"."state" = 'leased' and "coldfeet"."wallet_jobs"."lease_token" is not null and "coldfeet"."wallet_jobs"."lease_until" is not null)
      or ("coldfeet"."wallet_jobs"."state" <> 'leased' and "coldfeet"."wallet_jobs"."lease_token" is null and "coldfeet"."wallet_jobs"."lease_until" is null))
);
--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD COLUMN "monitored_address" text;--> statement-breakpoint
ALTER TABLE "coldfeet"."evidence_checks" ADD CONSTRAINT "evidence_checks_participation_id_participations_id_fk" FOREIGN KEY ("participation_id") REFERENCES "coldfeet"."participations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."wallet_jobs" ADD CONSTRAINT "wallet_jobs_participation_id_participations_id_fk" FOREIGN KEY ("participation_id") REFERENCES "coldfeet"."participations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wallet_jobs_pending" ON "coldfeet"."wallet_jobs" USING btree ("run_at") WHERE "coldfeet"."wallet_jobs"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "wallet_jobs_leased" ON "coldfeet"."wallet_jobs" USING btree ("lease_until") WHERE "coldfeet"."wallet_jobs"."state" = 'leased';--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD CONSTRAINT "valid_monitored_address" CHECK ("coldfeet"."participations"."monitored_address" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$');