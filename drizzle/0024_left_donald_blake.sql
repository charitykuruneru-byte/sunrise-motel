ALTER TABLE "hospitality_expenses" ADD COLUMN "department" varchar(8) DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "hospitality_payments" ADD COLUMN "department" varchar(8) DEFAULT 'food' NOT NULL;--> statement-breakpoint
ALTER TABLE "hospitality_expenses" ADD CONSTRAINT "hospitality_expenses_department_valid" CHECK ("hospitality_expenses"."department" in ('food', 'bar', 'general'));--> statement-breakpoint
ALTER TABLE "hospitality_payments" ADD CONSTRAINT "hospitality_payments_department_valid" CHECK ("hospitality_payments"."department" in ('food', 'bar'));