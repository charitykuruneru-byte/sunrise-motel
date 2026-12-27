CREATE TABLE "quote_requests" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"quote_number" varchar(32) NOT NULL,
	"company_name" varchar(180),
	"contact_name" varchar(160) NOT NULL,
	"contact_email" varchar(180),
	"contact_phone" varchar(40),
	"check_in" varchar(10) NOT NULL,
	"check_out" varchar(10) NOT NULL,
	"rooms_count" integer NOT NULL,
	"guests_count" integer NOT NULL,
	"room_lines_json" text DEFAULT '[]' NOT NULL,
	"subtotal" integer NOT NULL,
	"tax_amount" integer NOT NULL,
	"total_amount" integer NOT NULL,
	"tax_inclusive" boolean NOT NULL,
	"availability_note" text NOT NULL,
	"notes" text,
	"status" varchar(24) DEFAULT 'requested' NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"created_by_id" varchar(36),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_requests_quote_number_unique" UNIQUE("quote_number")
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "issued_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "invoices" SET "issued_at" = "created_at" WHERE "issued_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "issued_at" SET DEFAULT now();
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "issued_at" SET NOT NULL;