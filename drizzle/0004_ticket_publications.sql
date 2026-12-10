CREATE TABLE "coldfeet"."publications" (
	"participation_id" uuid PRIMARY KEY NOT NULL,
	"slug" uuid DEFAULT gen_random_uuid() NOT NULL,
	"include_note" boolean NOT NULL,
	"include_amount" boolean NOT NULL,
	"include_address" boolean NOT NULL,
	"include_signature" boolean NOT NULL,
	"blind_consent" boolean NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "publications_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "coldfeet"."publications" ADD CONSTRAINT "publications_participation_id_participations_id_fk" FOREIGN KEY ("participation_id") REFERENCES "coldfeet"."participations"("id") ON DELETE cascade ON UPDATE no action;