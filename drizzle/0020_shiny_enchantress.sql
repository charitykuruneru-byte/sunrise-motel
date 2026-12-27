CREATE TABLE "mra_tax_periods" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"period_from" varchar(10) NOT NULL,
	"period_to" varchar(10) NOT NULL,
	"gross_sales" integer DEFAULT 0 NOT NULL,
	"recorded_sales_base" integer DEFAULT 0 NOT NULL,
	"output_vat" integer DEFAULT 0 NOT NULL,
	"input_vat_credit" integer DEFAULT 0 NOT NULL,
	"net_vat_due" integer DEFAULT 0 NOT NULL,
	"unclassified_sales" integer DEFAULT 0 NOT NULL,
	"guest_count" integer DEFAULT 0 NOT NULL,
	"room_nights" integer DEFAULT 0 NOT NULL,
	"activity_count" integer DEFAULT 0 NOT NULL,
	"snapshot_json" text NOT NULL,
	"prepared_by" varchar(160) NOT NULL,
	"prepared_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mra_tax_periods_valid_range" CHECK ("mra_tax_periods"."period_from" <= "mra_tax_periods"."period_to"),
	CONSTRAINT "mra_tax_periods_amounts_nonnegative" CHECK ("mra_tax_periods"."gross_sales" >= 0 and "mra_tax_periods"."recorded_sales_base" >= 0 and "mra_tax_periods"."output_vat" >= 0 and "mra_tax_periods"."input_vat_credit" >= 0 and "mra_tax_periods"."unclassified_sales" >= 0)
);
--> statement-breakpoint
CREATE TABLE "mra_tax_remittances" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"period_id" varchar(36) NOT NULL,
	"amount" integer NOT NULL,
	"paid_on" varchar(10) NOT NULL,
	"payment_reference" varchar(96) NOT NULL,
	"method" varchar(24) DEFAULT 'bank' NOT NULL,
	"recorded_by" varchar(160) NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mra_tax_remittances_amount_positive" CHECK ("mra_tax_remittances"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "vat_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "vat_invoice_number" varchar(96);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tax_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tax_rate_bp" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tax_inclusive" boolean;--> statement-breakpoint
ALTER TABLE "mra_tax_remittances" ADD CONSTRAINT "mra_tax_remittances_period_id_mra_tax_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."mra_tax_periods"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mra_tax_periods_range_unique" ON "mra_tax_periods" USING btree ("period_from","period_to");--> statement-breakpoint
CREATE INDEX "mra_tax_remittances_period_idx" ON "mra_tax_remittances" USING btree ("period_id","paid_on");--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_vat_amount_nonnegative" CHECK ("expenses"."vat_amount" >= 0 and "expenses"."vat_amount" <= "expenses"."amount");--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_vat_invoice_required" CHECK ("expenses"."vat_amount" = 0 or "expenses"."vat_invoice_number" is not null);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_tax_amount_valid" CHECK ("orders"."tax_amount" >= 0 and "orders"."tax_amount" <= "orders"."total");