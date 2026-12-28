CREATE TABLE "hospitality_shift_summaries" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"shift_id" varchar(36) NOT NULL,
	"food_sales" integer NOT NULL,
	"bar_sales" integer NOT NULL,
	"food_cash" integer NOT NULL,
	"bar_cash" integer NOT NULL,
	"cash_sales_receipt_total" integer NOT NULL,
	"cashless_entries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by_id" varchar(36),
	"updated_by_label" varchar(160) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hospitality_shift_summaries_shift_id_unique" UNIQUE("shift_id"),
	CONSTRAINT "hospitality_shift_summaries_amounts_nonnegative" CHECK ("hospitality_shift_summaries"."food_sales" >= 0 and "hospitality_shift_summaries"."bar_sales" >= 0 and "hospitality_shift_summaries"."food_cash" >= 0 and "hospitality_shift_summaries"."bar_cash" >= 0 and "hospitality_shift_summaries"."cash_sales_receipt_total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "hospitality_shift_summaries" ADD CONSTRAINT "hospitality_shift_summaries_shift_id_hospitality_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."hospitality_shifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hospitality_shift_summaries_updated_idx" ON "hospitality_shift_summaries" USING btree ("updated_at");