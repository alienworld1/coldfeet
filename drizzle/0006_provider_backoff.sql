CREATE TABLE "coldfeet"."provider_backoff" (
	"provider" text PRIMARY KEY NOT NULL,
	"resume_at" timestamp with time zone NOT NULL
);
