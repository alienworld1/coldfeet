CREATE TYPE "coldfeet"."card_state" AS ENUM('unsent', 'sending', 'sent', 'unavailable', 'uncertain');--> statement-breakpoint
CREATE TYPE "coldfeet"."link_purpose" AS ENUM('connect', 'access');--> statement-breakpoint
CREATE TABLE "coldfeet"."icebox_departures" (
	"cooldown_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	CONSTRAINT "icebox_departures_cooldown_id_actor_id_pk" PRIMARY KEY("cooldown_id","actor_id")
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."iceboxes" (
	"cooldown_id" uuid PRIMARY KEY NOT NULL,
	"share_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"creator_id" uuid,
	"creation_key" uuid NOT NULL,
	"reason_summary" jsonb,
	CONSTRAINT "iceboxes_share_id_unique" UNIQUE("share_id"),
	CONSTRAINT "iceboxes_creator_id_creation_key_unique" UNIQUE("creator_id","creation_key")
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."link_challenges" (
	"secret_hash" text PRIMARY KEY NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"purpose" "coldfeet"."link_purpose" NOT NULL,
	"actor_id" uuid NOT NULL,
	"session_hash" text,
	"telegram_user_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"destination" text,
	CONSTRAINT "link_challenges_id_unique" UNIQUE("id"),
	CONSTRAINT "link_purpose_scope" CHECK (("coldfeet"."link_challenges"."purpose" = 'connect' and "coldfeet"."link_challenges"."session_hash" is not null)
      or ("coldfeet"."link_challenges"."purpose" = 'access' and "coldfeet"."link_challenges"."session_hash" is null and "coldfeet"."link_challenges"."telegram_user_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."telegram_cards" (
	"cooldown_id" uuid PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"thread_id" integer,
	"message_id" integer,
	"state" "coldfeet"."card_state" DEFAULT 'unsent' NOT NULL,
	"desired_version" integer DEFAULT 1 NOT NULL,
	"rendered_version" integer DEFAULT 0 NOT NULL,
	"finalized" boolean DEFAULT false NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."telegram_identities" (
	"telegram_user_id" text PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	CONSTRAINT "telegram_identities_actor_id_unique" UNIQUE("actor_id")
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."telegram_selections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"update_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"sender_id" text NOT NULL,
	"options" jsonb NOT NULL,
	"duration" integer NOT NULL,
	"selected_index" integer,
	"choice_key" uuid,
	"chosen_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "telegram_selections_update_id_unique" UNIQUE("update_id")
);
--> statement-breakpoint
CREATE TABLE "coldfeet"."telegram_updates" (
	"id" text PRIMARY KEY NOT NULL,
	"operation_key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"callback_id" text,
	"payload" jsonb,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" "coldfeet"."job_state" DEFAULT 'pending' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "telegram_updates_operation_key_unique" UNIQUE("operation_key"),
	CONSTRAINT "telegram_updates_callback_id_unique" UNIQUE("callback_id")
);
--> statement-breakpoint
ALTER TABLE "coldfeet"."participations" ADD COLUMN "share_reason" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "coldfeet"."icebox_departures" ADD CONSTRAINT "icebox_departures_cooldown_id_iceboxes_cooldown_id_fk" FOREIGN KEY ("cooldown_id") REFERENCES "coldfeet"."iceboxes"("cooldown_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."icebox_departures" ADD CONSTRAINT "icebox_departures_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "coldfeet"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."iceboxes" ADD CONSTRAINT "iceboxes_cooldown_id_cooldowns_id_fk" FOREIGN KEY ("cooldown_id") REFERENCES "coldfeet"."cooldowns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."iceboxes" ADD CONSTRAINT "iceboxes_creator_id_actors_id_fk" FOREIGN KEY ("creator_id") REFERENCES "coldfeet"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."link_challenges" ADD CONSTRAINT "link_challenges_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "coldfeet"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."link_challenges" ADD CONSTRAINT "link_challenges_session_hash_sessions_token_hash_fk" FOREIGN KEY ("session_hash") REFERENCES "coldfeet"."sessions"("token_hash") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."telegram_cards" ADD CONSTRAINT "telegram_cards_cooldown_id_iceboxes_cooldown_id_fk" FOREIGN KEY ("cooldown_id") REFERENCES "coldfeet"."iceboxes"("cooldown_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."telegram_identities" ADD CONSTRAINT "telegram_identities_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "coldfeet"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coldfeet"."telegram_selections" ADD CONSTRAINT "telegram_selections_update_id_telegram_updates_id_fk" FOREIGN KEY ("update_id") REFERENCES "coldfeet"."telegram_updates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "icebox_departures_actor_id_index" ON "coldfeet"."icebox_departures" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "link_challenges_expires_at_index" ON "coldfeet"."link_challenges" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "link_challenges_session_hash_index" ON "coldfeet"."link_challenges" USING btree ("session_hash");--> statement-breakpoint
CREATE INDEX "link_challenges_actor_id_index" ON "coldfeet"."link_challenges" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "telegram_cards_due" ON "coldfeet"."telegram_cards" USING btree ("run_at") WHERE "coldfeet"."telegram_cards"."state" in ('unsent', 'sending', 'sent') and "coldfeet"."telegram_cards"."desired_version" > "coldfeet"."telegram_cards"."rendered_version";--> statement-breakpoint
CREATE INDEX "telegram_selections_expires_at_index" ON "coldfeet"."telegram_selections" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "telegram_updates_received_at_index" ON "coldfeet"."telegram_updates" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "telegram_updates_pending" ON "coldfeet"."telegram_updates" USING btree ("run_at") WHERE "coldfeet"."telegram_updates"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "telegram_updates_leased" ON "coldfeet"."telegram_updates" USING btree ("lease_until") WHERE "coldfeet"."telegram_updates"."state" = 'leased';