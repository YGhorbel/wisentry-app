CREATE TABLE "waitlist_attempts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"ip_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "waitlist_signups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"mode" text NOT NULL,
	"url" text,
	"idea" text,
	"audience" text,
	"country" text NOT NULL,
	"model" text,
	"stage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"welcome_sent_at" timestamp with time zone,
	"team_notified_at" timestamp with time zone,
	CONSTRAINT "waitlist_signups_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE INDEX "waitlist_attempts_ip_time" ON "waitlist_attempts" USING btree ("ip_hash","created_at");