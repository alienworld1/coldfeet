CREATE TYPE "coldfeet"."adherence" AS ENUM('held', 'caved');--> statement-breakpoint
CREATE TYPE "coldfeet"."final_decision" AS ENUM('pass', 'thinking', 'proceed');--> statement-breakpoint
CREATE TYPE "coldfeet"."job_kind" AS ENUM('expiry', 'chart');--> statement-breakpoint
CREATE TYPE "coldfeet"."reported_action" AS ENUM('bought', 'sold');--> statement-breakpoint
CREATE TABLE "coldfeet"."charts" (
	"cooldown_id" uuid PRIMARY KEY NOT NULL,
	"series" jsonb
);
--> statement-breakpoint
ALTER TABLE "coldfeet"."cooldowns" DROP CONSTRAINT "five_minute_window";--> statement-breakpoint
DROP INDEX "coldfeet"."participations_actor_id_joined_at_index";--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ALTER COLUMN "reflection" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ALTER COLUMN "revealed_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "coldfeet"."cooldowns" ADD COLUMN "duration" integer DEFAULT 300 NOT NULL;--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ADD COLUMN "final" "coldfeet"."final_decision";--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ADD COLUMN "adherence" "coldfeet"."adherence";--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ADD COLUMN "reported_action" "coldfeet"."reported_action";--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ADD COLUMN "reported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "coldfeet"."jobs" ADD COLUMN "kind" "coldfeet"."job_kind" DEFAULT 'expiry' NOT NULL;--> statement-breakpoint
ALTER TABLE "coldfeet"."jobs" DROP CONSTRAINT "jobs_pkey";--> statement-breakpoint
ALTER TABLE "coldfeet"."jobs" ADD CONSTRAINT "jobs_cooldown_id_kind_pk" PRIMARY KEY("cooldown_id","kind");--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD COLUMN "amount" numeric;--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD COLUMN "ended_early_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "coldfeet"."charts" ADD CONSTRAINT "charts_cooldown_id_cooldowns_id_fk" FOREIGN KEY ("cooldown_id") REFERENCES "coldfeet"."cooldowns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "participations_actor_id_joined_at_id_index" ON "coldfeet"."participations" USING btree ("actor_id","joined_at","id");--> statement-breakpoint
ALTER TABLE "coldfeet"."cooldowns" ADD CONSTRAINT "supported_window" CHECK ("coldfeet"."cooldowns"."duration" in (300, 900, 3600, 86400)
        and "coldfeet"."cooldowns"."deadline" = "coldfeet"."cooldowns"."starts_at" + "coldfeet"."cooldowns"."duration" * interval '1 second');--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ADD CONSTRAINT "reflection_pair" CHECK (("coldfeet"."decisions"."reflection" is null) = ("coldfeet"."decisions"."revealed_at" is null));--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ADD CONSTRAINT "final_requires_reveal" CHECK ("coldfeet"."decisions"."final" is null or "coldfeet"."decisions"."revealed_at" is not null);--> statement-breakpoint
ALTER TABLE "coldfeet"."decisions" ADD CONSTRAINT "reported_trade_pair" CHECK (("coldfeet"."decisions"."reported_action" is null) = ("coldfeet"."decisions"."reported_at" is null));--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD CONSTRAINT "valid_intended_amount" CHECK ("coldfeet"."participations"."amount" > 0 and "coldfeet"."participations"."amount" < 1000000000);--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD CONSTRAINT "valid_early_end" CHECK ("coldfeet"."participations"."ended_early_at" >= "coldfeet"."participations"."joined_at");
--> statement-breakpoint
INSERT INTO "coldfeet"."jobs" ("cooldown_id", "kind", "run_at")
SELECT "id", 'chart', "deadline" + interval '20 seconds'
FROM "coldfeet"."cooldowns";
