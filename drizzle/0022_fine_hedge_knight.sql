CREATE TABLE "hospitality_expenses" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"shift_id" varchar(36) NOT NULL,
	"description" text NOT NULL,
	"amount" integer NOT NULL,
	"method" varchar(32) DEFAULT 'cash' NOT NULL,
	"paid_to" varchar(160),
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"requested_by_id" varchar(36),
	"requested_by_label" varchar(160) NOT NULL,
	"approved_by_id" varchar(36),
	"approved_by_label" varchar(160),
	"emergency_reason" text,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hospitality_expenses_amount_positive" CHECK ("hospitality_expenses"."amount" > 0),
	CONSTRAINT "hospitality_expenses_status_valid" CHECK ("hospitality_expenses"."status" in ('pending', 'approved', 'rejected', 'emergency')),
	CONSTRAINT "hospitality_expenses_emergency_reason_required" CHECK ("hospitality_expenses"."status" <> 'emergency' or "hospitality_expenses"."emergency_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "hospitality_family_members" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"name" varchar(160) NOT NULL,
	"phone" varchar(40),
	"note" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by_id" varchar(36),
	"created_by_label" varchar(160),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hospitality_payments" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"shift_id" varchar(36) NOT NULL,
	"sale_id" varchar(36) NOT NULL,
	"method" varchar(32) NOT NULL,
	"method_label" varchar(80),
	"amount" integer NOT NULL,
	"reference" varchar(96),
	"collected_by_id" varchar(36),
	"collected_by_label" varchar(160) NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hospitality_payments_amount_positive" CHECK ("hospitality_payments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "hospitality_sale_items" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"sale_id" varchar(36) NOT NULL,
	"department" varchar(8) NOT NULL,
	"item_name" varchar(160) NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" integer NOT NULL,
	"amount" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hospitality_sale_items_department_valid" CHECK ("hospitality_sale_items"."department" in ('food', 'bar')),
	CONSTRAINT "hospitality_sale_items_amount_valid" CHECK ("hospitality_sale_items"."quantity" > 0 and "hospitality_sale_items"."unit_price" >= 0 and "hospitality_sale_items"."amount" = "hospitality_sale_items"."quantity" * "hospitality_sale_items"."unit_price")
);
--> statement-breakpoint
CREATE TABLE "hospitality_sales" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"reference" varchar(32) NOT NULL,
	"shift_id" varchar(36) NOT NULL,
	"kind" varchar(12) DEFAULT 'paid' NOT NULL,
	"customer_name" varchar(160),
	"customer_phone" varchar(40),
	"family_member_id" varchar(36),
	"created_by_id" varchar(36),
	"created_by_label" varchar(160) NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hospitality_sales_kind_valid" CHECK ("hospitality_sales"."kind" in ('paid', 'credit', 'family')),
	CONSTRAINT "hospitality_sales_family_member_required" CHECK ("hospitality_sales"."kind" <> 'family' or "hospitality_sales"."family_member_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "hospitality_shift_declarations" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"shift_id" varchar(36) NOT NULL,
	"method" varchar(32) NOT NULL,
	"declared_amount" integer NOT NULL,
	"note" text,
	"declared_by_id" varchar(36),
	"declared_by_label" varchar(160) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hospitality_shift_declarations_amount_nonnegative" CHECK ("hospitality_shift_declarations"."declared_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "hospitality_shifts" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"business_date" varchar(10) NOT NULL,
	"shift_code" varchar(12) NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opened_by_id" varchar(36),
	"opened_by_label" varchar(160) NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by_id" varchar(36),
	"closed_by_label" varchar(160),
	"opening_cash" integer DEFAULT 0 NOT NULL,
	"counted_cash" integer,
	"mra_receipt_total" integer,
	"cash_book_receipt_total" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hospitality_shifts_code_valid" CHECK ("hospitality_shifts"."shift_code" in ('morning', 'evening')),
	CONSTRAINT "hospitality_shifts_status_valid" CHECK ("hospitality_shifts"."status" in ('open', 'closed')),
	CONSTRAINT "hospitality_shifts_opening_cash_nonnegative" CHECK ("hospitality_shifts"."opening_cash" >= 0),
	CONSTRAINT "hospitality_shifts_close_amounts_nonnegative" CHECK (("hospitality_shifts"."counted_cash" is null or "hospitality_shifts"."counted_cash" >= 0) and ("hospitality_shifts"."mra_receipt_total" is null or "hospitality_shifts"."mra_receipt_total" >= 0) and ("hospitality_shifts"."cash_book_receipt_total" is null or "hospitality_shifts"."cash_book_receipt_total" >= 0))
);
--> statement-breakpoint
ALTER TABLE "hospitality_expenses" ADD CONSTRAINT "hospitality_expenses_shift_id_hospitality_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."hospitality_shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hospitality_payments" ADD CONSTRAINT "hospitality_payments_shift_id_hospitality_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."hospitality_shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hospitality_payments" ADD CONSTRAINT "hospitality_payments_sale_id_hospitality_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."hospitality_sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hospitality_sale_items" ADD CONSTRAINT "hospitality_sale_items_sale_id_hospitality_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."hospitality_sales"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hospitality_sales" ADD CONSTRAINT "hospitality_sales_shift_id_hospitality_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."hospitality_shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hospitality_sales" ADD CONSTRAINT "hospitality_sales_family_member_id_hospitality_family_members_id_fk" FOREIGN KEY ("family_member_id") REFERENCES "public"."hospitality_family_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hospitality_shift_declarations" ADD CONSTRAINT "hospitality_shift_declarations_shift_id_hospitality_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."hospitality_shifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hospitality_expenses_shift_status_idx" ON "hospitality_expenses" USING btree ("shift_id","status");--> statement-breakpoint
CREATE INDEX "hospitality_family_members_active_name_idx" ON "hospitality_family_members" USING btree ("is_active","name");--> statement-breakpoint
CREATE INDEX "hospitality_payments_shift_method_idx" ON "hospitality_payments" USING btree ("shift_id","method");--> statement-breakpoint
CREATE INDEX "hospitality_payments_sale_idx" ON "hospitality_payments" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "hospitality_sale_items_sale_idx" ON "hospitality_sale_items" USING btree ("sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hospitality_sales_reference_unique" ON "hospitality_sales" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "hospitality_sales_shift_created_idx" ON "hospitality_sales" USING btree ("shift_id","created_at");--> statement-breakpoint
CREATE INDEX "hospitality_sales_kind_created_idx" ON "hospitality_sales" USING btree ("kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "hospitality_shift_declarations_shift_method_unique" ON "hospitality_shift_declarations" USING btree ("shift_id","method");--> statement-breakpoint
CREATE UNIQUE INDEX "hospitality_shifts_date_code_unique" ON "hospitality_shifts" USING btree ("business_date","shift_code");--> statement-breakpoint
CREATE INDEX "hospitality_shifts_date_status_idx" ON "hospitality_shifts" USING btree ("business_date","status");