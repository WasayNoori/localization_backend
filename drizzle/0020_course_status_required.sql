-- A course is Draft or Released, never unset: existing nulls become Draft (they were editable already).
UPDATE "courses" SET "status" = 'Draft' WHERE "status" IS NULL;--> statement-breakpoint
ALTER TABLE "courses" ALTER COLUMN "status" SET DEFAULT 'Draft';--> statement-breakpoint
ALTER TABLE "courses" ALTER COLUMN "status" SET NOT NULL;
