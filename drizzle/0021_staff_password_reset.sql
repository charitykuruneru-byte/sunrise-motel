CREATE TABLE "staff_password_reset_tokens" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"staff_id" varchar(36) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"request_ip" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_password_reset_tokens" ADD CONSTRAINT "staff_password_reset_tokens_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_password_reset_tokens_hash_unique" ON "staff_password_reset_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "staff_password_reset_tokens_staff_created_idx" ON "staff_password_reset_tokens" USING btree ("staff_id","created_at");